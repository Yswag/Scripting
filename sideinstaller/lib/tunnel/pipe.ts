import { concat, type Bytes } from "../util"

export const SOCKET_OPTIONS = { noDelay: true, writableHighWaterMark: 262144, readableHighWaterMark: 262144 }
export const QUEUE_LIMIT = 512 * 1024

export interface TunnelPipe {
  readonly checksumOffload: boolean
  send(data: Bytes): boolean
  onDrain(listener: () => void): void
  receive(): Promise<Bytes>
  destroy(): void
}

export function connectSocket(host: string, port: number, timeoutMs: number): Promise<any> {
  const net: any = require("node:net")
  const socket = net.createConnection({ host, port, ...SOCKET_OPTIONS })
  let handle: number | null = null
  return new Promise<any>((resolve, reject) => {
    handle = setTimeout(() => {
      socket.destroy()
      reject(new Error(`connecting to ${host}:${port} timed out after ${timeoutMs / 1000}s`))
    }, timeoutMs)
    socket.once("connect", () => resolve(socket))
    socket.once("error", (error: Error) => reject(new Error(`connecting to ${host}:${port}: ${error.message}`)))
  }).finally(() => {
    if (handle !== null) clearTimeout(handle)
  })
}

export class SocketReader {
  private chunks: Bytes[] = []
  private buffered = 0
  private waiter: (() => void) | null = null
  private ended: Error | null = null

  constructor(socket: any) {
    socket.on("data", (data: Uint8Array) => {
      this.chunks.push(new Uint8Array(data))
      this.buffered += data.length
      this.wake()
    })
    socket.on("end", () => this.end(new Error("the device closed the tunnel")))
    socket.on("close", () => this.end(new Error("the tunnel socket closed")))
    socket.on("error", (error: Error) => this.end(error))
  }

  private end(error: Error): void {
    if (this.ended === null) this.ended = error
    this.wake()
  }

  private wake(): void {
    const waiter = this.waiter
    this.waiter = null
    waiter?.()
  }

  private async fill(count: number): Promise<void> {
    while (this.buffered < count) {
      if (this.ended !== null) throw this.ended
      await new Promise<void>(resolve => { this.waiter = resolve })
    }
  }

  private take(count: number): Bytes {
    const all = this.chunks.length === 1 ? this.chunks[0] : concat(...this.chunks)
    this.chunks = count < all.length ? [all.subarray(count)] : []
    this.buffered -= count
    return all.subarray(0, count)
  }

  async exact(count: number): Promise<Bytes> {
    await this.fill(count)
    return this.take(count)
  }

  async some(): Promise<Bytes> {
    await this.fill(1)
    return this.take(this.buffered)
  }
}

export class PlainPipe implements TunnelPipe {
  private readonly reader: SocketReader

  constructor(private readonly socket: any, reader?: SocketReader, readonly checksumOffload: boolean = false) {
    this.reader = reader ?? new SocketReader(socket)
  }

  send(data: Bytes): boolean {
    this.socket.write(data)
    return this.socket.writableLength < QUEUE_LIMIT
  }

  onDrain(listener: () => void): void {
    this.socket.on("drain", listener)
  }

  receive(): Promise<Bytes> {
    return this.reader.some()
  }

  destroy(): void {
    try { this.socket.destroy() } catch { }
  }
}
