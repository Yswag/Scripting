// A RemoteXPC conversation on one service port.
//
// The RSD control connection already speaks this: an eight-frame HTTP/2 handshake, then XPC
// messages. A CoreDevice or cryptexd service is the same conversation on its own port, with one
// difference — replies come back on the reply channel, not the root one.
//
// Payloads big enough to matter (a developer image) go out on streams of their own, which means
// the peer's flow-control window has to be honoured: it starts at 64 KiB and only grows when the
// device says so.
import { type Bytes, concat } from "../util"
import {
  REPLY_CHANNEL,
  ROOT_CHANNEL,
  XPC_FLAG,
  decodeXpcBody,
  decodeXpcMessage,
  encodeXpcBody,
  encodeXpcMessage,
  http2DataFrame,
  http2HeadersFrame,
  http2PingReplyFrame,
  http2SettingsAckFrame,
  parseHttp2Frame,
  rsdHandshakeFrames,
  type XpcValue,
} from "../rpp"
import { toPlain } from "./rsd"
import type { ConnectionLender, StreamLoan, StreamRemainder } from "../tunnel"
import { TunnelStream, type ByteStream } from "./stream"

/** The HTTP/2 flow-control window before the peer says otherwise. */
const INITIAL_WINDOW = 65535
/** The largest DATA frame either side may send. */
const MAX_FRAME = 16384
/** Client-initiated streams start here: 1 and 3 are the root and reply channels. */
const FIRST_OUTBOUND_STREAM = 5

export class RemoteXpcSession {
  /** HTTP/2 frames can span reads, so the unframed tail lives here between calls. */
  private h2: Bytes = new Uint8Array(0)
  /** DATA payload accumulated per stream, also across reads. */
  private readonly streamData = new Map<number, Bytes>()
  /** How much each stream may still be sent, and the connection-wide budget beside it. */
  private readonly streamWindows = new Map<number, number>()
  private connectionWindow = INITIAL_WINDOW
  private defaultStreamWindow = INITIAL_WINDOW
  private nextStream = FIRST_OUTBOUND_STREAM
  private readonly owedReplies: Bytes[] = []
  private goodbye: Error | null = null

  private constructor(private readonly stream: ByteStream) {}

  /** Sends the handshake every RemoteXPC peer expects; no device handshake on a service port. */
  static async open(stream: ByteStream): Promise<RemoteXpcSession> {
    const session = new RemoteXpcSession(stream)
    for (const bytes of rsdHandshakeFrames()) {
      const frame = parseHttp2Frame(bytes)?.frame
      if (frame?.type === "data") session.spendWindow(frame.streamId, frame.payload.length)
      await stream.write(bytes)
    }
    return session
  }

  /** One method call. Replies arrive on the reply channel unless the service answers elsewhere. */
  async send(value: XpcValue, flags: number = XPC_FLAG.DataFlag | XPC_FLAG.AlwaysSet | XPC_FLAG.WantingReply): Promise<void> {
    const message = encodeXpcMessage(flags, encodeXpcBody(value), 1n)
    await this.writeStream(ROOT_CHANNEL, message)
  }

  /**
   * The next message with a body, as plain JavaScript.
   *
   * Empty dictionaries and bodyless frames are the peer's keepalives: they are skipped rather than
   * handed to a caller that is waiting for an answer.
   */
  async receive(): Promise<unknown> {
    for (;;) {
      const body = this.take(REPLY_CHANNEL)
      if (body !== undefined) {
        if (body === null) continue
        const plain = toPlain(body)
        if (plain === null) continue
        if (typeof plain === "object" && !Array.isArray(plain) && !(plain instanceof Uint8Array)) {
          if (Object.keys(plain as Record<string, unknown>).length === 0) continue
        }
        return plain
      }
      await this.readMore()
    }
  }

  /**
   * The next message on either the reply channel or the root one, as plain JavaScript.
   *
   * Most RemoteXPC services answer on the reply channel, but the install coordinator's remote
   * installer sends its own progress messages back on whichever channel it likes — the reference
   * readers watch both. A bodyless frame comes back as null rather than being skipped, because there
   * a bodyless frame is the service saying something happened.
   */
  async receiveEither(): Promise<unknown> {
    for (;;) {
      for (const channel of [REPLY_CHANNEL, ROOT_CHANNEL]) {
        const body = this.take(channel)
        if (body === undefined) continue
        return body === null ? null : toPlain(body)
      }
      await this.readMore()
    }
  }

  /**
   * Pushes one payload as its own stream: HEAders, a file-transfer preamble, the bytes, then the
   * end of the stream.
   *
   * `transferId` is the id the request announced (`xpcFileTransfer`), and `index` orders the
   * streams the way the request listed them.
   */
  async sendFileTransfer(index: number, transferId: bigint, payload: Bytes): Promise<void> {
    const streamId = await this.openFileTransfer(index, transferId)
    await this.writeStream(streamId, payload)
    await this.stream.write(http2DataFrame(new Uint8Array(0), streamId, true))
  }

  async lendFileTransfer(index: number, transferId: bigint, lender: ConnectionLender, stopOn: Bytes[]): Promise<StreamLoan> {
    if (!(this.stream instanceof TunnelStream)) throw new Error("remote xpc: only a tunnel connection can be lent")
    const streamId = await this.openFileTransfer(index, transferId)
    while (this.midMessage()) await this.readMore()
    const loan = await lender.lendStream(this.stream.connection, {
      id: streamId, connectionWindow: this.connectionWindow, streamWindow: this.windowOf(streamId),
      initialWindow: this.defaultStreamWindow, unread: this.h2, stopOn,
    })
    this.h2 = new Uint8Array(0)
    return loan
  }

  resume(remainder: StreamRemainder): void {
    this.connectionWindow = remainder.connectionWindow
    this.defaultStreamWindow = remainder.initialWindow
    this.push(remainder.received)
  }

  takeReceived(): unknown[] {
    const messages: unknown[] = []
    for (const channel of [REPLY_CHANNEL, ROOT_CHANNEL]) {
      for (let body = this.take(channel); body !== undefined; body = this.take(channel)) {
        if (body !== null) messages.push(toPlain(body))
      }
    }
    return messages
  }

  private async openFileTransfer(index: number, transferId: bigint): Promise<number> {
    const streamId = this.nextStream + index * 2
    await this.stream.write(http2HeadersFrame(streamId))
    await this.writeStream(streamId, encodeXpcMessage(XPC_FLAG.FileTxStreamRequest | XPC_FLAG.AlwaysSet, null, transferId))
    return streamId
  }

  private midMessage(): boolean {
    for (const buffer of this.streamData.values()) {
      let rest = buffer
      while (rest.length > 0) {
        const message = decodeXpcMessage(rest)
        if (message === null) return true
        rest = rest.subarray(24 + (message.body?.length ?? 0))
      }
    }
    return false
  }

  async close(): Promise<void> {
    if (this.stream.close !== undefined) await this.stream.close()
  }

  /** Writes one message, splitting it and waiting whenever the peer's window is spent. */
  private async writeStream(streamId: number, bytes: Bytes): Promise<void> {
    let at = 0
    while (at < bytes.length) {
      const room = await this.reserveWindow(streamId)
      const piece = bytes.subarray(at, at + room)
      await this.stream.write(http2DataFrame(piece, streamId))
      at += piece.length
    }
  }

  /** How much may go out now; reads frames until the answer is not zero. */
  private async reserveWindow(streamId: number): Promise<number> {
    for (;;) {
      const room = Math.min(this.windowOf(streamId), this.connectionWindow, MAX_FRAME)
      if (room > 0) {
        this.spendWindow(streamId, room)
        return room
      }
      await this.readMore()
    }
  }

  private spendWindow(streamId: number, length: number): void {
    this.streamWindows.set(streamId, this.windowOf(streamId) - length)
    this.connectionWindow -= length
  }

  private windowOf(streamId: number): number {
    return this.streamWindows.get(streamId) ?? this.defaultStreamWindow
  }

  private async readMore(): Promise<void> {
    if (this.goodbye !== null) throw this.goodbye
    const chunk = await this.stream.read()
    if (chunk === null) throw new Error("remote xpc: the device closed while a message was expected")
    this.push(chunk)
    for (const reply of this.owedReplies.splice(0)) await this.stream.write(reply)
  }

  /** Appends a chunk and drains every complete HTTP/2 frame it completes. */
  private push(chunk: Bytes): void {
    this.h2 = concat(this.h2, chunk)
    for (;;) {
      const parsed = parseHttp2Frame(this.h2)
      if (parsed === null) return
      this.h2 = this.h2.subarray(parsed.consumed)

      const frame = parsed.frame
      if (frame.type === "settings") {
        if ((frame.flags & 0x01) !== 0) continue
        for (const [id, value] of frame.settings) {
          if (id !== 0x04) continue
          // Streams already open move by the same difference, as HTTP/2 requires.
          const delta = value - this.defaultStreamWindow
          this.defaultStreamWindow = value
          for (const [stream, window] of this.streamWindows) {
            this.streamWindows.set(stream, window + delta)
          }
        }
        this.owedReplies.push(http2SettingsAckFrame())
        continue
      }
      if (frame.type === "windowUpdate") {
        if (frame.streamId === 0) this.connectionWindow += frame.increment
        else this.streamWindows.set(frame.streamId, this.windowOf(frame.streamId) + frame.increment)
        continue
      }
      if (frame.type === "ping") {
        if (!frame.ack) this.owedReplies.push(http2PingReplyFrame(frame.payload))
        continue
      }
      if (frame.type === "goAway" && frame.errorCode !== 0) {
        this.goodbye = new Error(`remote xpc: the device ended the connection with HTTP/2 error ${frame.errorCode}${frame.debug.length > 0 ? ` (${frame.debug})` : ""}`)
        continue
      }
      if (frame.type !== "data") continue

      const previous = this.streamData.get(frame.streamId)
      this.streamData.set(frame.streamId, concat(previous ?? new Uint8Array(0), frame.payload))
    }
  }

  /** One whole message off `channel`, `undefined` while the buffer holds no complete one. */
  private take(channel: number): XpcValue | null | undefined {
    const buffer = this.streamData.get(channel)
    if (buffer === undefined || buffer.length === 0) return undefined

    const message = decodeXpcMessage(buffer)
    if (message === null) return undefined

    const bodyLength = message.body === null ? 0 : message.body.length
    this.streamData.set(channel, buffer.subarray(24 + bodyLength))

    if (message.body === null || bodyLength === 0) return null
    return decodeXpcBody(message.body)
  }
}
