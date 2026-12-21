import net from "node:net"
import { ConnectionClosedError } from "@fuman/net"
import type { ITelegramConnection, TelegramTransport } from "@mtcute/core"
import type { BasicDcOption } from "@mtcute/core/utils.js"
import { getIntermediateCtor } from "./mtcute"

interface Waiter {
  into: Uint8Array
  resolve: (n: number) => void
  reject: (e: unknown) => void
}

function toBytes(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data
  const maybe = data as { toUint8Array?: () => Uint8Array }
  if (typeof maybe.toUint8Array === "function") return maybe.toUint8Array()
  return new Uint8Array(data as ArrayBuffer)
}

class TcpConnection implements ITelegramConnection {
  private socket: net.Socket
  private chunks: Uint8Array[] = []
  private waiters: Waiter[] = []
  private failure: Error | null = null
  private writeTail: Promise<void> = Promise.resolve()

  constructor(socket: net.Socket) {
    this.socket = socket
    socket.on("data", (data: unknown) => this.onData(toBytes(data)))
    socket.on("error", (err: unknown) => this.fail(err instanceof Error ? err : new Error(String(err))))
    socket.on("close", () => this.fail(new ConnectionClosedError()))
  }

  get localAddress(): null {
    return null
  }

  get remoteAddress(): null {
    return null
  }

  private onData(bytes: Uint8Array): void {
    let rest = bytes
    while (rest.length > 0 && this.waiters.length > 0) {
      const waiter = this.waiters.shift()!
      const n = Math.min(rest.length, waiter.into.length)
      waiter.into.set(rest.subarray(0, n))
      rest = rest.subarray(n)
      waiter.resolve(n)
    }
    if (rest.length > 0) {
      this.chunks.push(rest.slice())
    }
  }

  private fail(err: Error): void {
    if (this.failure) return
    this.failure = err
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(err)
    }
  }

  private pull(into: Uint8Array): number {
    let n = 0
    while (n < into.length && this.chunks.length > 0) {
      const head = this.chunks[0]
      const take = Math.min(head.length, into.length - n)
      into.set(head.subarray(0, take), n)
      if (take === head.length) this.chunks.shift()
      else this.chunks[0] = head.subarray(take)
      n += take
    }
    return n
  }

  read(into: Uint8Array): Promise<number> {
    if (this.chunks.length > 0) return Promise.resolve(this.pull(into))
    if (this.failure) return Promise.reject(this.failure)
    return new Promise((resolve, reject) => {
      this.waiters.push({ into, resolve, reject })
    })
  }

  write(bytes: Uint8Array): Promise<void> {
    const next = this.writeTail.then(() => this.send(bytes))
    this.writeTail = next.catch(() => {})
    return next
  }

  private send(bytes: Uint8Array): Promise<void> {
    if (this.failure) return Promise.reject(this.failure)
    return new Promise((resolve, reject) => {
      this.socket.write(bytes, (err: unknown) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  close(): void {
    this.fail(new ConnectionClosedError())
    this.socket.destroy()
  }
}

export class ScriptingTcpTransport implements TelegramTransport {
  connect(dc: BasicDcOption, abortSignal: AbortSignal): Promise<ITelegramConnection> {
    return new Promise((resolve, reject) => {
      const socket = net.connect({
        host: dc.ipAddress,
        port: dc.port,
        noDelay: true,
        writableHighWaterMark: 262144,
        readableHighWaterMark: 262144,
      })
      const detach = () => {
        try {
          abortSignal.removeEventListener("abort", onAbort)
        } catch {}
      }
      const onAbort = () => {
        detach()
        socket.destroy()
        reject(new Error("connection aborted"))
      }
      if (abortSignal.aborted) {
        onAbort()
        return
      }
      abortSignal.addEventListener("abort", onAbort)
      socket.once("connect", () => {
        detach()
        resolve(new TcpConnection(socket))
      })
      socket.once("error", (err: unknown) => {
        detach()
        reject(err)
      })
    })
  }

  packetCodec(): any {
    const Ctor = getIntermediateCtor()
    return new Ctor()
  }
}
