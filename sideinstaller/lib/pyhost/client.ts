import { concat, holdPython, setPythonRunner, utf8 } from "../util"
import { hostSource } from "./host"

export interface RelayFields {
  host: string
  port: number
  psk: string
  tls?: "auto" | "python"
  checksum?: boolean
}

export interface RelayEndpoint {
  port: number
  checksumOffload: boolean
  lending: boolean
}

export interface DirectFields {
  hostId: string
  systemBuid: string
  hostCertificate: string
  hostPrivateKey: string
  deviceCertificate: string
}

export interface DirectEndpoint {
  port: number
  clientAddress: string
  serverAddress: string
  mtu: number
  rsdPort: number
  lending: boolean
}

export interface DirectAfcEndpoint {
  relay: number
  session: string
}

export interface DirectProbeResult {
  state: "active" | "noService" | "off"
  interface: "wifi" | "hotspot" | "other" | null
  hasInterface: boolean
  error: string
}

export interface LentConnection {
  source: string
  destination: string
  localPort: number
  remotePort: number
  seq: number
  ack: number
  window: number
  wscale: number
  mss: number
}

export interface LendStart {
  relay: number
  session: string
  connection: LentConnection
  packet?: number
  stream?: LentStream
}

export interface LentStream {
  id: number
  connectionWindow: number
  streamWindow: number
  initialWindow: number
  received: string
  stopOn: string[]
}

export type PackageRecord = {
  name: string
  mode: number
  date: number
  time: number
  method: number
  size: number
  packed: number
  crc?: number
} & ({ data: string } | { path: string, offset: number })

export type StreamOperation =
  | { kind: "package", records: PackageRecord[], size: number }
  | { kind: "pause", paused: boolean }

export type LendOperation =
  | { kind: "mkdir", path: string }
  | { kind: "remove", path: string }
  | { kind: "exists", path: string }
  | { kind: "upload", path: string, local: string, size: number }
  | { kind: "upload", path: string, parts: LendPart[], size: number, append?: boolean }

export interface LendPart {
  path: string
  offset: number
  length: number
  inflate?: { size: number, crc: number }
}

export interface LendOperationResult {
  bytes?: number
  exists?: boolean
  stopped?: boolean
}

export interface LendState {
  seq: number
  ack: number
  window: number
  packet: number
  stream: StreamLeftover | null
}

export interface StreamLeftover {
  received: string
  ended: boolean
  connectionWindow: number
  initialWindow: number
  tcp: { seq: number, ack: number, window: number }
}

export class LendError extends Error {
  constructor(message: string, readonly code: number | null, readonly stream: StreamLeftover | null = null) {
    super(message)
    this.name = "LendError"
  }
}

const LEND_TIMEOUT_MS = 30 * 60_000
const LARGEST_WRITE = 256 * 1024

function streamLeftover(reply: any): StreamLeftover | null {
  if (typeof reply?.received !== "string") return null
  return {
    received: reply.received, ended: reply.streamEnded === true,
    connectionWindow: Number(reply.connectionWindow), initialWindow: Number(reply.initialWindow),
    tcp: { seq: Number(reply.seq), ack: Number(reply.ack), window: Number(reply.window) },
  }
}

export interface PythonHost {
  exec(script: string): Promise<{ exitCode: number, output: string }>
  relay(fields: RelayFields): Promise<RelayEndpoint>
  direct(fields: DirectFields): Promise<DirectEndpoint>
  directAfc(link: number): Promise<DirectAfcEndpoint>
  directProbe(fields: { hostId: string, systemBuid: string }): Promise<DirectProbeResult>
  lendStart(fields: LendStart): Promise<void>
  lendOperation(relay: number, session: string, operation: LendOperation | StreamOperation): Promise<LendOperationResult>
  lendEnd(relay: number, session: string): Promise<LendState>
  lendProgress(relay: number, session: string): Promise<number>
  reflector(fields: { port: number, privateKey: string, peerPublicKey: string }): Promise<number>
  stopReflector(port: number): Promise<boolean>
  keypair(): Promise<{ privateKey: string, publicKey: string }>
  stats(): Promise<{ handshakes: number, received: number, sent: number, problem: string | null } | null>
  ping(): Promise<void>
  close(): void
}

const START_ATTEMPTS = 3
const START_TIMEOUT_MS = 8000

let current: PythonHost | null = null
let release: (() => void) | null = null

function pythonPresent(): boolean {
  return typeof (globalThis as any).Python?.run === "function"
}

export function pythonHostRunning(): boolean {
  return current !== null
}

function connect(port: number, timeoutMs: number): Promise<any> {
  const net: any = require("node:net")
  const socket = net.createConnection({ host: "127.0.0.1", port, noDelay: true })
  return new Promise<any>((resolve, reject) => {
    const handle = setTimeout(() => {
      socket.destroy()
      reject(new Error(`host: connecting to 127.0.0.1:${port} timed out`))
    }, timeoutMs)
    socket.once("connect", () => {
      clearTimeout(handle)
      resolve(socket)
    })
    socket.once("error", (error: Error) => {
      clearTimeout(handle)
      reject(error)
    })
  })
}

class HostConnection implements PythonHost {
  private nextId = 1
  private buffered: Uint8Array = new Uint8Array(0)
  private outgoing: Uint8Array[] = []
  private sending = false
  private readonly waiting = new Map<number, (message: any) => void>()

  constructor(private readonly socket: any, private readonly onClose: () => void) {
    socket.on("data", (data: Uint8Array) => this.receive(data))
    socket.on("close", () => this.__closed())
    socket.on("error", () => this.__closed())
  }

  private __closed(): void {
    for (const waiter of this.waiting.values()) waiter({ ok: false, error: "the host went away" })
    this.waiting.clear()
    this.onClose()
  }

  private receive(data: Uint8Array): void {
    const joined = new Uint8Array(this.buffered.length + data.length)
    joined.set(this.buffered)
    joined.set(data, this.buffered.length)
    this.buffered = joined
    for (;;) {
      const at = this.buffered.indexOf(10)
      if (at === -1) return
      const line = new TextDecoder().decode(this.buffered.subarray(0, at))
      this.buffered = this.buffered.subarray(at + 1)
      let message: any = null
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      const waiter = this.waiting.get(message?.id)
      if (waiter === undefined) continue
      this.waiting.delete(message.id)
      waiter(message)
    }
  }

  private call(payload: Record<string, unknown>, timeoutMs: number): Promise<any> {
    const id = this.nextId++
    return new Promise<any>((resolve, reject) => {
      const handle = setTimeout(() => {
        this.waiting.delete(id)
        reject(new Error(`host: no reply to ${String(payload.cmd)} in ${timeoutMs} ms`))
      }, timeoutMs)
      this.waiting.set(id, (message: any) => {
        clearTimeout(handle)
        resolve(message)
      })
      this.outgoing.push(utf8(JSON.stringify({ id, ...payload }) + "\n"))
      if (!this.sending) void this.sendOutgoing()
    })
  }

  private async sendOutgoing(): Promise<void> {
    this.sending = true
    while (this.outgoing.length > 0) {
      const batch: Uint8Array[] = []
      let room = LARGEST_WRITE
      while (room > 0 && this.outgoing.length > 0) {
        const piece = this.outgoing[0].subarray(0, room)
        if (piece.length === this.outgoing[0].length) this.outgoing.shift()
        else this.outgoing[0] = this.outgoing[0].subarray(piece.length)
        batch.push(piece)
        room -= piece.length
      }
      await new Promise<void>(resolve => { this.socket.write(batch.length === 1 ? batch[0] : concat(...batch), () => resolve()) })
    }
    this.sending = false
  }

  async ping(): Promise<void> {
    const reply = await this.call({ cmd: "ping" }, 3000)
    if (reply?.ok !== true) throw new Error(`host: ping refused (${String(reply?.error)})`)
  }

  async exec(script: string): Promise<{ exitCode: number, output: string }> {
    const reply = await this.call({ cmd: "exec", script }, 600_000)
    if (reply?.ok !== true) throw new Error(`host: exec failed: ${String(reply?.error)}`)
    return { exitCode: Number(reply.exitCode ?? 1), output: String(reply.output ?? "") }
  }

  async relay(fields: RelayFields): Promise<RelayEndpoint> {
    const reply = await this.call({ cmd: "relay", fields }, 8000)
    if (reply?.ok !== true) throw new Error(String(reply?.error ?? "the host refused the relay"))
    return { port: Number(reply.port), checksumOffload: reply.checksumOffload === true, lending: reply.lending === true }
  }

  async direct(fields: DirectFields): Promise<DirectEndpoint> {
    const reply = await this.call({ cmd: "direct", fields }, 40_000)
    if (reply?.ok !== true) throw new Error(`direct: ${String(reply?.error ?? "the host refused the direct tunnel")}`)
    return {
      port: Number(reply.port),
      clientAddress: String(reply.clientAddress),
      serverAddress: String(reply.serverAddress),
      mtu: Number(reply.mtu),
      rsdPort: Number(reply.rsdPort),
      lending: reply.lending === true,
    }
  }

  async directAfc(link: number): Promise<DirectAfcEndpoint> {
    const reply = await this.call({ cmd: "directAfc", fields: { link } }, 40_000)
    if (reply?.ok !== true) throw new Error(`direct: ${String(reply?.error ?? "the host refused the AFC connection")}`)
    return { relay: Number(reply.port), session: String(reply.session) }
  }

  async directProbe(fields: { hostId: string, systemBuid: string }): Promise<DirectProbeResult> {
    const reply = await this.call({ cmd: "directProbe", fields }, 12_000)
    if (reply?.ok !== true) throw new Error(String(reply?.error ?? "the host refused the direct probe"))
    const state = reply.state === "active" || reply.state === "noService" ? reply.state : "off"
    const kind = reply.interface === "wifi" || reply.interface === "hotspot" || reply.interface === "other" ? reply.interface : null
    return { state, interface: kind, hasInterface: reply.hasInterface === true, error: typeof reply.error === "string" ? reply.error : "" }
  }

  private async lend(cmd: string, fields: Record<string, unknown>, timeoutMs: number): Promise<any> {
    const reply = await this.call({ cmd, fields }, timeoutMs)
    if (reply?.ok !== true) {
      throw new LendError(String(reply?.error ?? `the host refused ${cmd}`), typeof reply?.code === "number" ? reply.code : null, streamLeftover(reply))
    }
    return reply
  }

  async lendStart(fields: LendStart): Promise<void> {
    await this.lend("lendStart", { ...fields }, 8000)
  }

  async lendOperation(relay: number, session: string, operation: LendOperation | StreamOperation): Promise<LendOperationResult> {
    const reply = await this.lend("lendOp", { relay, session, ...operation }, LEND_TIMEOUT_MS)
    return {
      ...(typeof reply.bytes === "number" ? { bytes: reply.bytes } : {}),
      ...(typeof reply.exists === "boolean" ? { exists: reply.exists } : {}),
      ...(typeof reply.stopped === "boolean" ? { stopped: reply.stopped } : {}),
    }
  }

  async lendEnd(relay: number, session: string): Promise<LendState> {
    const reply = await this.lend("lendEnd", { relay, session }, LEND_TIMEOUT_MS)
    return {
      seq: Number(reply.seq), ack: Number(reply.ack), window: Number(reply.window), packet: Number(reply.packet),
      stream: streamLeftover(reply),
    }
  }

  async lendProgress(relay: number, session: string): Promise<number> {
    const reply = await this.call({ cmd: "lendProgress", relay, session }, 5000)
    return reply?.ok === true ? Number(reply.bytes) : 0
  }

  async reflector(fields: { port: number, privateKey: string, peerPublicKey: string }): Promise<number> {
    const reply = await this.call({ cmd: "reflector", fields }, 8000)
    if (reply?.ok !== true) throw new Error(String(reply?.error ?? "the host refused the reflector"))
    return Number(reply.port)
  }

  async stopReflector(port: number): Promise<boolean> {
    const reply = await this.call({ cmd: "stopReflector", port }, 5000)
    if (reply?.ok !== true) throw new Error(String(reply?.error ?? "the host refused to stop the reflector"))
    return reply.stopped === true
  }

  async keypair(): Promise<{ privateKey: string, publicKey: string }> {
    const reply = await this.call({ cmd: "keypair" }, 5000)
    if (reply?.ok !== true) throw new Error(String(reply?.error ?? "the host refused a keypair"))
    return { privateKey: String(reply.privateKey), publicKey: String(reply.publicKey) }
  }

  async stats(): Promise<{ handshakes: number, received: number, sent: number, problem: string | null } | null> {
    const reply = await this.call({ cmd: "stats" }, 5000)
    if (reply?.ok !== true || reply?.peer == null) return null
    return {
      handshakes: Number(reply.peer.handshakes),
      received: Number(reply.peer.received),
      sent: Number(reply.peer.sent),
      problem: typeof reply.peer.problem === "string" ? reply.peer.problem : null,
    }
  }

  close(): void {
    try { this.socket.destroy() } catch { }
  }
}

function freePort(): Promise<number> {
  const net: any = require("node:net")
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>(resolve => { setTimeout(() => resolve(), ms) })
}

export async function startPythonHost(): Promise<PythonHost> {
  if (current !== null) return current
  if (!pythonPresent()) throw new Error("host: this run has no Python")
  const python: any = (globalThis as any).Python
  let reason = "host: never listened"
  for (let attempt = 0; attempt < START_ATTEMPTS; attempt++) {
    const controlPort = await freePort()
    let exited = false
    const held = holdPython()
    void python.run(hostSource(controlPort)).then(
      () => { exited = true },
      () => { exited = true },
    )
    let socket: any = null
    const started = Date.now()
    while (socket === null && !exited && Date.now() - started < START_TIMEOUT_MS) {
      try {
        socket = await connect(controlPort, 1000)
      } catch {
        await sleep(100)
      }
    }
    if (socket === null) {
      held()
      reason = exited ? "host: exited before listening" : "host: did not start in time"
      continue
    }
    const connection = new HostConnection(socket, () => {
      if (current === connection) {
        current = null
        if (release !== null) {
          release()
          release = null
        }
      }
    })
    try {
      await connection.ping()
      current = connection
      release = held
      setPythonRunner(script => connection.exec(script))
      return connection
    } catch (error) {
      connection.close()
      held()
      reason = error instanceof Error ? error.message : String(error)
    }
  }
  throw new Error(reason)
}

export function closePythonHost(): void {
  const connection = current
  current = null
  setPythonRunner(null)
  if (connection !== null) connection.close()
  if (release !== null) {
    release()
    release = null
  }
}
