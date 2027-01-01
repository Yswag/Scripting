import { PairVerifyClient, SocketPeer, StreamChannel, signingKeyFor, type PairingFile } from "../rpp"
import { RsdClient, TunnelStream, requireService, type ByteStream, type RsdHandshake } from "../rsd"
import { openTunnel, type ConnectionLender, type TcpStats, type Tunnel, type TunnelEngine } from "../tunnel"
import { fromBase64, randomBytes } from "../util"
import type { TvRecord } from "./records"

import { TV_TUNNEL_PORT } from "../tv-probe"
export { TV_TUNNEL_PORT }

export interface OpenTvSessionOptions {
  timeoutMs?: number
  onStep?: (message: string) => void
}

export interface TvSession {
  readonly handshake: RsdHandshake
  readonly engine: TunnelEngine
  readonly lender: ConnectionLender | null
  open(serviceName: string): Promise<ByteStream>
  stats(): TcpStats
  close(): Promise<void>
}

function pairingFileOf(record: TvRecord): PairingFile {
  return {
    publicKey: fromBase64(record.host.publicKey),
    privateKey: fromBase64(record.host.privateKey),
    identifier: record.host.identifier,
    deviceAltIrk: fromBase64(record.deviceAltIrk),
  }
}

function within<T>(ms: number, label: string, work: Promise<T>): Promise<T> {
  let handle: number | null = null
  const timeout = new Promise<never>((_, reject) => {
    handle = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms)
  })
  return Promise.race([work, timeout]).finally(() => {
    if (handle !== null) clearTimeout(handle)
  })
}

function connectTcp(host: string, port: number, timeoutMs: number): Promise<any> {
  const net: any = require("node:net")
  const socket = net.createConnection({ host, port, noDelay: true })
  let handle: number | null = null
  return new Promise<any>((resolve, reject) => {
    handle = setTimeout(() => {
      try { socket.destroy() } catch { }
      reject(new Error(`connect ${host}:${port} timed out after ${timeoutMs / 1000}s`))
    }, timeoutMs)
    socket.once("connect", () => resolve(socket))
    socket.once("error", (error: Error) => reject(new Error(`connect ${host}:${port}: ${error.message}`)))
  }).finally(() => {
    if (handle !== null) clearTimeout(handle)
  })
}

export async function openTvSession(record: TvRecord, options: OpenTvSessionOptions = {}): Promise<TvSession> {
  const timeoutMs = options.timeoutMs ?? 20_000
  const say = options.onStep ?? (() => {})
  if (record.ip === null) throw new Error("Apple TV: the pairing record has no address")

  const socket = await connectTcp(record.ip, record.port ?? TV_TUNNEL_PORT, timeoutMs)
  let opened: Tunnel
  try {
    const peer = new SocketPeer(socket)
    const signingKey = await signingKeyFor(fromBase64(record.host.publicKey), fromBase64(record.host.privateKey))
    const verified = await within(timeoutMs, "pair-verify",
      new PairVerifyClient({ file: pairingFileOf(record), signingKey }, peer).run())
    say(`pair-verified; PSK ${verified.preSharedKey.length} bytes`)

    const channel = await StreamChannel.connect(verified.preSharedKey, peer)
    const listenerPort = await within(timeoutMs, "createListener", channel.createListener(verified.preSharedKey))
    say(`the Apple TV opened a tunnel listener on ${listenerPort}`)
    try { socket.destroy() } catch { }

    opened = await openTunnel({
      host: record.ip,
      listenerPort,
      preSharedKey: verified.preSharedKey,
      timeoutMs,
      onStep: say,
    })
  } catch (error) {
    try { socket.destroy() } catch { }
    throw error
  }

  try {
    const control = new TunnelStream(await within(timeoutMs, "the RSD control connection", opened.connect(opened.info.rsdPort)))
    const handshake = await within(timeoutMs, "the RSD handshake", RsdClient.connect(control, randomBytes(16)))
    say(`the Apple TV advertised ${handshake.services.size} services`)

    return {
      handshake,
      engine: opened.engine,
      lender: opened.lender,
      stats: () => opened.stats(),
      open: async (serviceName: string) => {
        const service = requireService(handshake, serviceName)
        return new TunnelStream(await opened.connect(service.port))
      },
      close: async () => {
        opened.close()
      },
    }
  } catch (error) {
    opened.close()
    throw error
  }
}
