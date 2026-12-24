import { concat, randomBytes, type Bytes } from "../util"
import type { TunnelPipe } from "./pipe"

const PROTOCOL_TCP = 6
const IPV6_HEADER = 40
const OUR_WSCALE = 8
const ADVERTISED_WINDOW = 0xfffe
const SEND_WINDOW = 1 << 20
const MSS_CAP = 16000
const DATA_HEADER = IPV6_HEADER + 20
const BATCH_SEGMENTS = 64
const BATCH_BYTES = 256 * 1024
const NO_OPTIONS = new Uint8Array(0)

export const TCP_FLAG = { FIN: 0x01, SYN: 0x02, RST: 0x04, PSH: 0x08, ACK: 0x10 } as const

export function parseIpv6(text: string): Bytes {
  const halves = text.split("::")
  if (halves.length > 2) throw new Error(`tcp: not an IPv6 address: ${text}`)
  const groups = (part: string): number[] => (part.length === 0 ? [] : part.split(":").map(group => parseInt(group, 16)))
  const left = groups(halves[0])
  const right = halves.length === 2 ? groups(halves[1]) : []
  const fill = halves.length === 2 ? 8 - left.length - right.length : 0
  const all = [...left, ...new Array<number>(Math.max(fill, 0)).fill(0), ...right]
  if (all.length !== 8 || fill < 0 || all.some(group => !(group >= 0 && group <= 0xffff))) {
    throw new Error(`tcp: not an IPv6 address: ${text}`)
  }
  const out = new Uint8Array(16)
  all.forEach((group, i) => {
    out[i * 2] = group >> 8
    out[i * 2 + 1] = group & 0xff
  })
  return out
}

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1

function fold(sum: number): number {
  while (sum > 0xffff) sum = (sum % 0x10000) + Math.floor(sum / 0x10000)
  return sum
}

function wordSum(bytes: Bytes): number {
  let sum = 0
  let i = 0
  if (bytes.byteOffset % 4 === 0) {
    const count = bytes.length >>> 2
    const words = new Uint32Array(bytes.buffer, bytes.byteOffset, count)
    for (let w = 0; w < count; w++) sum += words[w]
    sum = fold(sum)
    if (LITTLE_ENDIAN) sum = ((sum & 0xff) << 8) | (sum >>> 8)
    i = count << 2
  }
  for (; i + 1 < bytes.length; i += 2) sum += (bytes[i] << 8) | bytes[i + 1]
  if (i < bytes.length) sum += bytes[i] << 8
  return sum
}

export function tcpChecksum(source: Bytes, destination: Bytes, segment: Bytes): number {
  const sum = wordSum(source) + wordSum(destination) + (segment.length >>> 16) + (segment.length & 0xffff) + PROTOCOL_TCP + wordSum(segment)
  return ~fold(sum) & 0xffff
}

function seqLt(a: number, b: number): boolean {
  return ((b - a) | 0) > 0
}

function seqLte(a: number, b: number): boolean {
  return ((b - a) | 0) >= 0
}

export function windowScaleOf(options: Bytes): number | null {
  let i = 0
  while (i < options.length) {
    const kind = options[i]
    if (kind === 0) return null
    if (kind === 1) {
      i++
      continue
    }
    if (i + 1 >= options.length || options[i + 1] < 2) return null
    if (kind === 3 && options[i + 1] === 3 && i + 2 < options.length) return Math.min(options[i + 2], 14)
    i += options[i + 1]
  }
  return null
}

export interface TcpSegment {
  sourcePort: number
  destinationPort: number
  seq: number
  ack: number
  flags: number
  window: number
  options: Bytes
  payload: Bytes
}

export function parseSegment(bytes: Bytes): TcpSegment {
  if (bytes.length < 20) throw new Error(`tcp: a segment of ${bytes.length} bytes`)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const offset = (bytes[12] >> 4) * 4
  return {
    sourcePort: view.getUint16(0),
    destinationPort: view.getUint16(2),
    seq: view.getUint32(4),
    ack: view.getUint32(8),
    flags: bytes[13],
    window: view.getUint16(14),
    options: bytes.subarray(20, offset),
    payload: bytes.subarray(offset),
  }
}

export interface TcpHandover {
  source: Bytes
  destination: Bytes
  localPort: number
  remotePort: number
  seq: number
  ack: number
  window: number
  wscale: number
  mss: number
}

export interface TcpReclaim {
  seq: number
  ack: number
  window: number
}

interface PendingWrite {
  bytes: Bytes
  offset: number
  resolve: () => void
  reject: (error: Error) => void
}

export class TcpConnection {
  seq: number
  ack = 0
  state: "connecting" | "open" | "closed" = "connecting"
  lent = false
  peerWindow = 0
  peerWscale = 0
  inFlight = 0
  readonly unacked: { seq: number, length: number }[] = []
  readonly writes: PendingWrite[] = []
  private readonly chunks: Bytes[] = []
  private error: Error | null = null
  private finished = false
  private waiter: (() => void) | null = null
  private idleWaiters: Array<{ resolve: () => void, reject: (error: Error) => void }> = []
  private opening: { resolve: (connection: TcpConnection) => void, reject: (error: Error) => void } | null = null

  constructor(
    private readonly stack: TunnelTcp, readonly localPort: number, readonly remotePort: number, initialSequence: number,
  ) {
    this.seq = initialSequence >>> 0
  }


  awaitOpen(): Promise<TcpConnection> {
    return new Promise<TcpConnection>((resolve, reject) => { this.opening = { resolve, reject } })
  }

  opened(): void {
    this.state = "open"
    this.opening?.resolve(this)
    this.opening = null
  }

  wake(): void {
    const waiter = this.waiter
    this.waiter = null
    waiter?.()
  }

  deliver(bytes: Bytes): void {
    this.chunks.push(bytes.slice())
    this.wake()
  }

  finish(): void {
    this.finished = true
    this.wake()
  }

  get idle(): boolean {
    return this.inFlight === 0 && this.writes.length === 0
  }

  settleIdle(): void {
    if (!this.idle) return
    for (const waiter of this.idleWaiters.splice(0)) waiter.resolve()
  }

  async lend(): Promise<TcpHandover> {
    if (this.lent) throw new Error(`tcp: port ${this.remotePort} is already lent`)
    if (this.state !== "open") throw new Error(`tcp: port ${this.remotePort} is not open`)
    if (!this.idle) await new Promise<void>((resolve, reject) => { this.idleWaiters.push({ resolve, reject }) })
    if (this.state !== "open") throw this.error ?? new Error(`tcp: port ${this.remotePort} closed while waiting to lend it`)
    this.lent = true
    return this.stack.handover(this)
  }

  takeUnread(): Bytes {
    return concat(...this.chunks.splice(0))
  }

  returnUnread(bytes: Bytes): void {
    if (bytes.length > 0) this.chunks.unshift(bytes)
  }

  reclaim(state: TcpReclaim): void {
    if (!this.lent) throw new Error(`tcp: port ${this.remotePort} was not lent`)
    this.seq = state.seq >>> 0
    this.ack = state.ack >>> 0
    this.peerWindow = state.window
    this.lent = false
    this.stack.pump(this)
  }

  abandon(error: Error): void {
    this.lent = false
    this.stack.forget(this, error)
  }

  fail(error: Error): void {
    if (this.error === null) this.error = error
    this.state = "closed"
    for (const waiter of this.idleWaiters.splice(0)) waiter.reject(error)
    for (const pending of this.writes.splice(0)) pending.reject(error)
    this.opening?.reject(error)
    this.opening = null
    this.wake()
  }

  async read(maximum: number = 16384): Promise<Bytes | null> {
    for (;;) {
      const chunk = this.chunks.shift()
      if (chunk !== undefined) {
        if (chunk.length <= maximum) return chunk
        this.chunks.unshift(chunk.subarray(maximum))
        return chunk.subarray(0, maximum)
      }
      if (this.finished) return null
      if (this.error !== null) throw this.error
      if (this.state === "closed") return null
      await new Promise<void>(resolve => { this.waiter = resolve })
    }
  }

  write(bytes: Bytes | ArrayBuffer): Promise<void> {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    if (this.error !== null) return Promise.reject(this.error)
    if (this.state === "closed") return Promise.reject(new Error(`tcp: port ${this.remotePort} is closed`))
    if (this.lent) return Promise.reject(new Error(`tcp: port ${this.remotePort} is lent`))
    if (view.length === 0) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      this.writes.push({ bytes: view, offset: 0, resolve, reject })
      this.stack.pump(this)
    })
  }

  async close(): Promise<void> {
    this.stack.close(this)
  }
}

/**
 * What this stack has spent its time on.
 *
 * `blockedMs` is time with a full transmit pipe — the relay or socket not taking bytes fast
 * enough; `windowMs` is time with data queued and no room in the peer's window, which is the
 * device acknowledging too slowly. The first is our side, the second is the far side.
 */
export interface TcpStats {
  /** TCP payload bytes written, acknowledgements excluded. */
  bytes: number
  packets: number
  /** Time spent inside `send`: building the header and checksum, then handing the packet on. */
  sendMs: number
  blockedMs: number
  windowMs: number
}

export interface TunnelTcpOptions {
  mtu: number
  leftover?: Bytes
  initialSequence?: () => number
}

export class TunnelTcp {
  private readonly source: Bytes
  private readonly destination: Bytes
  /** The largest payload one segment carries. A write of exactly this becomes one packet. */
  readonly mss: number
  private readonly connections = new Map<number, TcpConnection>()
  private readonly initialSequence: () => number
  private inbound: Bytes
  private failure: Error | null = null
  private blocked = false
  private sentBytes = 0
  private sentPackets = 0
  private sendMs = 0
  private blockedMs = 0
  private blockedAt = 0
  private windowMs = 0
  private windowAt = 0

  constructor(private readonly pipe: TunnelPipe, clientAddress: string, serverAddress: string, options: TunnelTcpOptions) {
    this.source = parseIpv6(clientAddress)
    this.destination = parseIpv6(serverAddress)
    this.mss = Math.min(options.mtu, MSS_CAP) - 60
    this.inbound = options.leftover ?? new Uint8Array(0)
    this.initialSequence = options.initialSequence ?? (() => new DataView(randomBytes(4).buffer).getUint32(0))
    pipe.onDrain(() => {
      this.drain()
      for (const connection of this.connections.values()) this.pump(connection)
    })
    void this.receiveLoop()
  }

  get failed(): Error | null {
    return this.failure
  }

  private async receiveLoop(): Promise<void> {
    try {
      for (;;) {
        while (this.inbound.length >= IPV6_HEADER) {
          if (this.inbound[0] >> 4 !== 6) throw new Error(`tcp: not an IPv6 packet (0x${this.inbound[0].toString(16)})`)
          const total = IPV6_HEADER + ((this.inbound[4] << 8) | this.inbound[5])
          if (this.inbound.length < total) break
          const nextHeader = this.inbound[6]
          const payload = this.inbound.subarray(IPV6_HEADER, total)
          this.inbound = this.inbound.subarray(total)
          if (nextHeader === PROTOCOL_TCP) this.onSegment(parseSegment(payload))
        }
        this.inbound = concat(this.inbound, await this.pipe.receive())
      }
    } catch (error) {
      this.failure = error instanceof Error ? error : new Error(String(error))
      for (const connection of this.connections.values()) connection.fail(this.failure)
      this.connections.clear()
    }
  }

  stats(): TcpStats {
    return {
      bytes: this.sentBytes, packets: this.sentPackets, sendMs: this.sendMs,
      blockedMs: this.blockedMs, windowMs: this.windowMs,
    }
  }

  /** Time the transmit pipe has been full, counted from the moment it refused a packet. */
  private block(): void {
    if (this.blocked) return
    this.blocked = true
    this.blockedAt = Date.now()
  }

  private drain(): void {
    if (!this.blocked) return
    this.blockedMs += Date.now() - this.blockedAt
    this.blocked = false
  }

  private writePacket(
    target: Uint8Array, at: number, connection: TcpConnection, seq: number, flags: number, payload: Bytes, options: Bytes,
  ): number {
    const optionBytes = (options.length + 3) & ~3
    const segmentLength = 20 + optionBytes + payload.length
    target[at] = 0x60
    target[at + 4] = segmentLength >> 8
    target[at + 5] = segmentLength & 0xff
    target[at + 6] = PROTOCOL_TCP
    target[at + 7] = 255
    target.set(this.source, at + 8)
    target.set(this.destination, at + 24)

    const segmentAt = at + IPV6_HEADER
    const view = new DataView(target.buffer, target.byteOffset + segmentAt)
    view.setUint16(0, connection.localPort)
    view.setUint16(2, connection.remotePort)
    view.setUint32(4, seq >>> 0)
    view.setUint32(8, flags & TCP_FLAG.ACK ? connection.ack >>> 0 : 0)
    target[segmentAt + 12] = (5 + optionBytes / 4) << 4
    target[segmentAt + 13] = flags
    view.setUint16(14, ADVERTISED_WINDOW)
    target.set(options, segmentAt + 20)
    target.fill(1, segmentAt + 20 + options.length, segmentAt + 20 + optionBytes)
    target.set(payload, segmentAt + 20 + optionBytes)
    if (!this.pipe.checksumOffload) {
      view.setUint16(16, tcpChecksum(this.source, this.destination, target.subarray(segmentAt, segmentAt + segmentLength)))
    }
    return IPV6_HEADER + segmentLength
  }

  private transmit(packets: Bytes, count: number, payloadBytes: number, startedAt: number): void {
    if (!this.pipe.send(packets)) this.block()
    this.sendMs += Date.now() - startedAt
    this.sentPackets += count
    this.sentBytes += payloadBytes
  }

  private send(connection: TcpConnection, seq: number, flags: number, payload: Bytes, options: Bytes = NO_OPTIONS): void {
    const startedAt = Date.now()
    const packet = new Uint8Array(IPV6_HEADER + 20 + ((options.length + 3) & ~3) + payload.length)
    this.writePacket(packet, 0, connection, seq, flags, payload, options)
    this.transmit(packet, 1, payload.length, startedAt)
  }

  connect(port: number): Promise<TcpConnection> {
    if (this.failure !== null) return Promise.reject(this.failure)
    let localPort = 0
    do localPort = 49152 + Math.floor(Math.random() * 16383)
    while (this.connections.has(localPort))
    const connection = new TcpConnection(this, localPort, port, this.initialSequence())
    this.connections.set(localPort, connection)
    const opened = connection.awaitOpen()
    const options = new Uint8Array([2, 4, this.mss >> 8, this.mss & 0xff, 3, 3, OUR_WSCALE])
    this.send(connection, connection.seq, TCP_FLAG.SYN, new Uint8Array(0), options)
    return opened
  }

  handover(connection: TcpConnection): TcpHandover {
    return {
      source: this.source, destination: this.destination,
      localPort: connection.localPort, remotePort: connection.remotePort,
      seq: connection.seq, ack: connection.ack,
      window: connection.peerWindow, wscale: connection.peerWscale, mss: this.mss,
    }
  }

  forget(connection: TcpConnection, error: Error): void {
    if (this.connections.get(connection.localPort) === connection) this.connections.delete(connection.localPort)
    connection.fail(error)
  }

  pump(connection: TcpConnection): void {
    if (connection.state !== "open" || connection.lent) return
    while (connection.writes.length > 0 && !this.blocked) {
      const room = Math.min(SEND_WINDOW, connection.peerWindow) - connection.inFlight
      if (room <= 0) {
        if (this.windowAt === 0) this.windowAt = Date.now()
        return
      }
      if (this.windowAt !== 0) {
        this.windowMs += Date.now() - this.windowAt
        this.windowAt = 0
      }
      this.sendBatch(connection, room)
    }
  }

  private sendBatch(connection: TcpConnection, room: number): void {
    const startedAt = Date.now()
    const payloads: Bytes[] = []
    let total = 0
    let budget = room
    for (let index = 0; index < connection.writes.length && budget > 0 && payloads.length < BATCH_SEGMENTS && total < BATCH_BYTES;) {
      const write = connection.writes[index]
      const length = Math.min(this.mss, budget, write.bytes.length - write.offset)
      payloads.push(write.bytes.subarray(write.offset, write.offset + length))
      write.offset += length
      budget -= length
      total += DATA_HEADER + length
      if (write.offset === write.bytes.length) index++
    }
    const packets = new Uint8Array(total)
    let at = 0
    let payloadBytes = 0
    for (const payload of payloads) {
      at += this.writePacket(packets, at, connection, connection.seq, TCP_FLAG.PSH | TCP_FLAG.ACK, payload, NO_OPTIONS)
      connection.unacked.push({ seq: connection.seq, length: payload.length })
      connection.seq = (connection.seq + payload.length) >>> 0
      connection.inFlight += payload.length
      payloadBytes += payload.length
    }
    while (connection.writes.length > 0 && connection.writes[0].offset === connection.writes[0].bytes.length) {
      connection.writes.shift()!.resolve()
    }
    this.transmit(packets, payloads.length, payloadBytes, startedAt)
  }

  close(connection: TcpConnection): void {
    if (this.connections.get(connection.localPort) !== connection) return
    this.connections.delete(connection.localPort)
    if (connection.state === "open" && this.failure === null) {
      this.send(connection, connection.seq, TCP_FLAG.FIN | TCP_FLAG.ACK, new Uint8Array(0))
    }
    connection.fail(new Error(`tcp: port ${connection.remotePort} was closed`))
  }

  private onSegment(segment: TcpSegment): void {
    const connection = this.connections.get(segment.destinationPort)
    if (connection === undefined || connection.lent) return

    if (segment.flags & TCP_FLAG.ACK) {
      while (connection.unacked.length > 0) {
        const head = connection.unacked[0]
        if (!seqLte((head.seq + head.length) >>> 0, segment.ack)) break
        connection.unacked.shift()
        connection.inFlight -= head.length
      }
      connection.settleIdle()
    }

    if (segment.flags & TCP_FLAG.RST) {
      this.connections.delete(connection.localPort)
      connection.fail(new Error(`tcp: the device reset the connection to port ${connection.remotePort}`))
      return
    }

    if (connection.state === "connecting") {
      if ((segment.flags & (TCP_FLAG.SYN | TCP_FLAG.ACK)) === (TCP_FLAG.SYN | TCP_FLAG.ACK)) {
        connection.ack = (segment.seq + 1) >>> 0
        connection.seq = (connection.seq + 1) >>> 0
        connection.peerWscale = windowScaleOf(segment.options) ?? 0
        connection.peerWindow = segment.window << connection.peerWscale
        this.send(connection, connection.seq, TCP_FLAG.ACK, new Uint8Array(0))
        connection.opened()
      }
      return
    }
    if (connection.state !== "open") return

    connection.peerWindow = segment.window << connection.peerWscale
    const end = (segment.seq + segment.payload.length) >>> 0
    let acknowledge = false
    if (segment.payload.length === 0 && !(segment.flags & TCP_FLAG.FIN) && ((segment.seq + 1) >>> 0) === connection.ack) {
      acknowledge = true
    } else if (segment.payload.length > 0) {
      if (seqLte(segment.seq, connection.ack) && seqLt(connection.ack, end)) {
        connection.deliver(segment.payload.subarray((connection.ack - segment.seq) >>> 0))
        connection.ack = end
      }
      acknowledge = true
    }
    if (segment.flags & TCP_FLAG.FIN) {
      if (end === connection.ack) {
        connection.ack = (connection.ack + 1) >>> 0
        connection.finish()
      }
      acknowledge = true
    }
    if (acknowledge) this.send(connection, connection.seq, TCP_FLAG.ACK, new Uint8Array(0))
    this.pump(connection)
  }

  destroy(): void {
    const error = new Error("tcp: the tunnel was closed")
    for (const connection of this.connections.values()) connection.fail(error)
    this.connections.clear()
    if (this.failure === null) this.failure = error
    this.pipe.destroy()
  }
}
