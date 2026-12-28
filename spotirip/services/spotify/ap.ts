import { SYSTEM_INFORMATION, VERSION_STRING } from "./constants"
import { decodeApResponse, decodeApWelcome, decodeLoginFailed, encodeClientHello, encodeClientResponseEncrypted, encodeClientResponsePlaintext } from "./proto/ap"
import { DiffieHellman, verifyServerSignature } from "./dh"
import { Shannon } from "./shannon"
import { asciiBytes, bytesEqual, concatBytes, hmacSha1, randomBytes, type Bytes } from "./crypto"

function nodeNet(): any {
  return require("node:net")
}

const PACKET_LOGIN: number = 0xab
const PACKET_APWELCOME: number = 0xac
const PACKET_AUTHFAILURE: number = 0xad

class Channel {
  private socket: any
  private available: Bytes = new Uint8Array(0)
  private pending: { size: number; resolve: (value: Bytes) => void; reject: (error: Error) => void } | null = null
  private failure: Error | null = null
  private closed: boolean = false

  private constructor(socket: any) {
    this.socket = socket
    socket.on("data", (chunk: any): void => {
      try {
        const bytes: Bytes = chunk instanceof Uint8Array ? new Uint8Array(chunk) : Uint8Array.from(chunk)
        this.available = concatBytes(this.available, bytes)
        this.flush()
      } catch (error) {
        this.failure = error instanceof Error ? error : new Error(String(error))
        this.flush()
      }
    })
    socket.on("error", (error: unknown): void => {
      this.failure = error instanceof Error ? error : new Error(String(error))
      this.flush()
    })
    socket.on("close", (): void => {
      this.closed = true
      if (this.failure === null) this.failure = new Error("accesspoint connection closed")
      this.flush()
    })
  }

  static connect(host: string, port: number, timeoutMs: number): Promise<Channel> {
    return new Promise<Channel>((resolve, reject) => {
      const socket = nodeNet().createConnection({ host, port, noDelay: true })
      let settled = false
      const timer = setTimeout((): void => {
        if (settled) return
        settled = true
        try { socket.destroy() } catch {}
        reject(new Error("accesspoint connect timeout"))
      }, timeoutMs)
      socket.once("connect", (): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        socket.setTimeout(timeoutMs, (): void => { try { socket.destroy() } catch {} })
        resolve(new Channel(socket))
      })
      socket.once("error", (error: unknown): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      })
    })
  }

  private flush(): void {
    if (this.pending === null) return
    if (this.available.length >= this.pending.size) {
      const pending = this.pending
      this.pending = null
      const value = this.available.slice(0, pending.size)
      this.available = this.available.slice(pending.size)
      pending.resolve(value)
      return
    }
    if (this.failure !== null) {
      const pending = this.pending
      this.pending = null
      pending.reject(this.failure)
    }
  }

  readExactly(size: number): Promise<Bytes> {
    if (this.available.length >= size) {
      const value = this.available.slice(0, size)
      this.available = this.available.slice(size)
      return Promise.resolve(value)
    }
    if (this.failure !== null) return Promise.reject(this.failure)
    return new Promise<Bytes>((resolve, reject) => {
      this.pending = { size, resolve, reject }
    })
  }

  write(bytes: Bytes): void {
    this.socket.write(Buffer.from(bytes))
  }

  close(): void {
    try { this.socket.destroy() } catch {}
  }
}

function writePlainMessage(channel: Channel, withHello: boolean, payload: Bytes): Bytes {
  const parts: Bytes[] = []
  let helloLength = 0
  if (withHello) {
    parts.push(new Uint8Array([0, 4]))
    helloLength = 2
  }
  const total = helloLength + 4 + payload.length
  parts.push(new Uint8Array([(total >>> 24) & 0xff, (total >>> 16) & 0xff, (total >>> 8) & 0xff, total & 0xff]))
  parts.push(payload)
  const bytes = concatBytes(...parts)
  channel.write(bytes)
  return bytes
}

async function readPlainMessage(channel: Channel): Promise<{ headerBytes: Bytes; payload: Bytes }> {
  const lengthBytes = await channel.readExactly(4)
  const total = (lengthBytes[0] << 24) | (lengthBytes[1] << 16) | (lengthBytes[2] << 8) | lengthBytes[3]
  if (total < 4) throw new Error("accesspoint: invalid message length " + total)
  const payload = await channel.readExactly(total - 4)
  return { headerBytes: concatBytes(lengthBytes, payload), payload }
}

export interface AccesspointLoginResult {
  username: string
  credentials: Bytes
}

export async function accesspointLogin(address: string, token: string, deviceId: string, timeoutMs: number = 20000): Promise<AccesspointLoginResult> {
  const split = address.lastIndexOf(":")
  if (split <= 0) throw new Error("accesspoint: invalid address " + address)
  const host = address.slice(0, split)
  const port = Number(address.slice(split + 1))
  const channel = await Channel.connect(host, port, timeoutMs)
  try {
    const dh = new DiffieHellman()
    const nonce = randomBytes(16)
    const hello = encodeClientHello(nonce, dh.publicKeyBytes())
    const helloBytes = writePlainMessage(channel, true, hello)
    const response = await readPlainMessage(channel)
    const decoded = decodeApResponse(response.payload)
    if (decoded.loginFailed !== null) {
      throw new Error("accesspoint login failed: " + decoded.loginFailed.errorCode + " " + decoded.loginFailed.description)
    }
    if (decoded.challenge === null) throw new Error("accesspoint: missing challenge")
    if (!verifyServerSignature(decoded.challenge.gs, decoded.challenge.gsSignature)) throw new Error("accesspoint: invalid server signature")
    dh.exchange(decoded.challenge.gs)
    const exchangeData = concatBytes(helloBytes, response.headerBytes)
    const sharedSecret = dh.sharedSecretBytes()
    let macData: Bytes = new Uint8Array(0)
    for (let round = 1; round < 6; round += 1) {
      macData = concatBytes(macData, hmacSha1(sharedSecret, concatBytes(exchangeData, new Uint8Array([round]))))
    }
    const responseHmac = hmacSha1(macData.slice(0, 20), exchangeData)
    writePlainMessage(channel, false, encodeClientResponsePlaintext(responseHmac))
    const sendCipher = new Shannon(macData.slice(20, 52))
    const recvCipher = new Shannon(macData.slice(52, 84))

    const payload = encodeClientResponseEncrypted({
      token: asciiBytes(token),
      deviceId,
      systemInformation: SYSTEM_INFORMATION,
      versionString: VERSION_STRING,
    })
    const packet = new Uint8Array(3 + payload.length)
    packet[0] = PACKET_LOGIN
    packet[1] = (payload.length >>> 8) & 0xff
    packet[2] = payload.length & 0xff
    packet.set(payload, 3)
    sendCipher.nonceU32(0)
    sendCipher.encrypt(packet)
    const sendMac = new Uint8Array(4)
    sendCipher.finish(sendMac)
    channel.write(concatBytes(packet, sendMac))

    recvCipher.nonceU32(0)
    const header = await channel.readExactly(3)
    recvCipher.decrypt(header)
    const payloadLength = (header[1] << 8) | header[2]
    const body = await channel.readExactly(payloadLength)
    recvCipher.decrypt(body)
    const expectedMac = await channel.readExactly(4)
    const actualMac = new Uint8Array(4)
    recvCipher.finish(actualMac)
    if (!bytesEqual(actualMac, expectedMac)) throw new Error("accesspoint: invalid packet mac")
    if (header[0] === PACKET_APWELCOME) {
      const welcome = decodeApWelcome(body)
      return { username: welcome.canonicalUsername, credentials: welcome.reusableAuthCredentials }
    }
    if (header[0] === PACKET_AUTHFAILURE) {
      const failed = decodeLoginFailed(body)
      throw new Error("accesspoint login failed: " + failed.errorCode + " " + failed.description)
    }
    throw new Error("accesspoint: unexpected packet " + header[0])
  } finally {
    channel.close()
  }
}
