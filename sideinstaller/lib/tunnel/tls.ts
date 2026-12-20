import { concat, equal, randomBytes, u16be, type Bytes } from "../util"
import { QUEUE_LIMIT, SocketReader, type TunnelPipe } from "./pipe"

const CT_CHANGE_CIPHER_SPEC = 0x14
const CT_ALERT = 0x15
const CT_HANDSHAKE = 0x16
const CT_APPLICATION_DATA = 0x17
const HS_CLIENT_HELLO = 0x01
const HS_SERVER_HELLO = 0x02
const HS_SERVER_HELLO_DONE = 0x0e
const HS_CLIENT_KEY_EXCHANGE = 0x10
const HS_FINISHED = 0x14
const TLS_MAX_PLAINTEXT = 16384

const ALERTS: Record<number, string> = {
  0: "close_notify", 10: "unexpected_message", 20: "bad_record_mac", 40: "handshake_failure",
  47: "illegal_parameter", 51: "decrypt_error", 70: "protocol_version", 71: "insufficient_security",
  80: "internal_error", 115: "unknown_psk_identity",
}

export interface CipherSuite {
  id: number
  name: string
  keyLength: number
  macLength: number
  prfHmac: (key: Bytes, data: Bytes) => Bytes
  recordHmac: (key: Bytes, data: Bytes) => Bytes
  transcriptHash: (data: Bytes) => Bytes
  cbc: string
}

function toData(bytes: Bytes): Data {
  const data = Data.fromArrayBuffer(bytes.slice().buffer as ArrayBuffer)
  if (data === null) throw new Error("tls: Data.fromArrayBuffer returned null")
  return data
}

function fromData(data: Data): Bytes {
  return new Uint8Array(data.toArrayBuffer())
}

const hmacSha1 = (key: Bytes, data: Bytes): Bytes => fromData(Crypto.hmacSHA1(toData(data), toData(key)))
const hmacSha256 = (key: Bytes, data: Bytes): Bytes => fromData(Crypto.hmacSHA256(toData(data), toData(key)))
const hmacSha384 = (key: Bytes, data: Bytes): Bytes => fromData(Crypto.hmacSHA384(toData(data), toData(key)))

export const CIPHER_SUITES: CipherSuite[] = [
  {
    id: 0x00af, name: "TLS_PSK_WITH_AES_256_CBC_SHA384", keyLength: 32, macLength: 48,
    prfHmac: hmacSha384, recordHmac: hmacSha384,
    transcriptHash: data => fromData(Crypto.sha384(toData(data))), cbc: "aes-256-cbc",
  },
  {
    id: 0x008c, name: "TLS_PSK_WITH_AES_128_CBC_SHA", keyLength: 16, macLength: 20,
    prfHmac: hmacSha256, recordHmac: hmacSha1,
    transcriptHash: data => fromData(Crypto.sha256(toData(data))), cbc: "aes-128-cbc",
  },
]

export function prf(suite: CipherSuite, secret: Bytes, label: string, seed: Bytes, length: number): Bytes {
  const labelSeed = concat(new TextEncoder().encode(label), seed)
  let a = suite.prfHmac(secret, labelSeed)
  const blocks: Bytes[] = []
  let total = 0
  while (total < length) {
    const block = suite.prfHmac(secret, concat(a, labelSeed))
    blocks.push(block)
    total += block.length
    a = suite.prfHmac(secret, a)
  }
  return concat(...blocks).slice(0, length)
}

export interface RecordKeys {
  suite: CipherSuite
  master: Bytes
  writeMac: Bytes
  readMac: Bytes
  writeKey: Bytes
  readKey: Bytes
}

export function deriveClientKeys(suite: CipherSuite, psk: Bytes, clientRandom: Bytes, serverRandom: Bytes): RecordKeys {
  const premaster = concat(u16be(psk.length), new Uint8Array(psk.length), u16be(psk.length), psk)
  const master = prf(suite, premaster, "master secret", concat(clientRandom, serverRandom), 48)
  const block = prf(suite, master, "key expansion", concat(serverRandom, clientRandom),
    suite.macLength * 2 + suite.keyLength * 2)
  let at = 0
  const take = (count: number): Bytes => {
    const out = block.slice(at, at + count)
    at += count
    return out
  }
  const clientMac = take(suite.macLength)
  const serverMac = take(suite.macLength)
  const clientKey = take(suite.keyLength)
  const serverKey = take(suite.keyLength)
  return { suite, master, writeMac: clientMac, readMac: serverMac, writeKey: clientKey, readKey: serverKey }
}

function recordMac(suite: CipherSuite, key: Bytes, seq: number, type: number, data: Bytes): Bytes {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setBigUint64(0, BigInt(seq))
  header[8] = type
  header[9] = 0x03
  header[10] = 0x03
  view.setUint16(11, data.length)
  return suite.recordHmac(key, concat(header, data))
}

function cbc(encrypt: boolean, suite: CipherSuite, key: Bytes, iv: Bytes, data: Bytes): Bytes {
  const nodeCrypto: any = require("node:crypto")
  const cipher = encrypt ? nodeCrypto.createCipheriv(suite.cbc, key, iv) : nodeCrypto.createDecipheriv(suite.cbc, key, iv)
  cipher.setAutoPadding(false)
  return concat(new Uint8Array(cipher.update(data)), new Uint8Array(cipher.final()))
}

export function sealRecord(keys: RecordKeys, seq: number, type: number, plaintext: Bytes, iv: Bytes = randomBytes(16)): Bytes {
  const body = concat(plaintext, recordMac(keys.suite, keys.writeMac, seq, type, plaintext))
  const padLength = 16 - (body.length % 16)
  const padded = concat(body, new Uint8Array(padLength).fill(padLength - 1))
  return concat(iv, cbc(true, keys.suite, keys.writeKey, iv, padded))
}

export function openRecord(keys: RecordKeys, seq: number, type: number, sealed: Bytes): Bytes {
  if (sealed.length < 32 || sealed.length % 16 !== 0) throw new Error(`tls: a sealed record of ${sealed.length} bytes`)
  const plain = cbc(false, keys.suite, keys.readKey, sealed.subarray(0, 16), sealed.subarray(16))
  const padValue = plain[plain.length - 1]
  const contentLength = plain.length - (padValue + 1)
  if (contentLength < keys.suite.macLength) throw new Error("tls: a record too short for its MAC")
  for (let i = contentLength; i < plain.length; i++) {
    if (plain[i] !== padValue) throw new Error("tls: bad record padding")
  }
  const content = plain.slice(0, contentLength - keys.suite.macLength)
  const mac = plain.subarray(contentLength - keys.suite.macLength, contentLength)
  if (!equal(mac, recordMac(keys.suite, keys.readMac, seq, type, content))) {
    throw new Error(`tls: bad record MAC (seq ${seq}, type ${type})`)
  }
  return content
}

function record(type: number, payload: Bytes): Bytes {
  return concat(new Uint8Array([type, 0x03, 0x03]), u16be(payload.length), payload)
}

function handshakeMessage(type: number, body: Bytes): Bytes {
  return concat(new Uint8Array([type, (body.length >> 16) & 0xff, (body.length >> 8) & 0xff, body.length & 0xff]), body)
}

function alertText(payload: Bytes): string {
  return `TLS alert ${payload[1]} (${ALERTS[payload[1]] ?? "unknown"})`
}

async function readRecord(reader: SocketReader): Promise<{ type: number, payload: Bytes }> {
  const header = await reader.exact(5)
  const type = header[0]
  const length = (header[3] << 8) | header[4]
  return { type, payload: (await reader.exact(length)).slice() }
}

function write(socket: any, bytes: Bytes): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    socket.write(bytes, (error?: Error) => (error ? reject(error) : resolve()))
  })
}

export class TlsPskPipe implements TunnelPipe {
  readonly checksumOffload = false
  private writeSeq = 1

  private constructor(
    private readonly socket: any,
    private readonly reader: SocketReader,
    private readonly keys: RecordKeys,
    private readSeq: number,
    readonly suiteName: string,
  ) {}

  static async handshake(socket: any, psk: Bytes): Promise<TlsPskPipe> {
    const reader = new SocketReader(socket)
    const clientRandom = randomBytes(32)
    const suites = concat(...CIPHER_SUITES.map(suite => u16be(suite.id)))
    const hello = handshakeMessage(HS_CLIENT_HELLO, concat(
      new Uint8Array([0x03, 0x03]), clientRandom, new Uint8Array([0x00]),
      u16be(suites.length), suites, new Uint8Array([0x01, 0x00])))
    let transcript = hello
    await write(socket, record(CT_HANDSHAKE, hello))

    let serverRandom: Bytes | null = null
    let suiteId = -1
    let pending: Bytes = new Uint8Array(0)
    let done = false
    while (!done) {
      const { type, payload } = await readRecord(reader)
      if (type === CT_ALERT) throw new Error(`tls: ${alertText(payload)} during the server hello`)
      if (type !== CT_HANDSHAKE) throw new Error(`tls: expected a handshake record, got type ${type}`)
      pending = concat(pending, payload)
      while (pending.length >= 4) {
        const length = (pending[1] << 16) | (pending[2] << 8) | pending[3]
        if (pending.length < 4 + length) break
        const message = pending.slice(0, 4 + length)
        pending = pending.slice(4 + length)
        transcript = concat(transcript, message)
        if (message[0] === HS_SERVER_HELLO) {
          serverRandom = message.slice(6, 38)
          const sessionLength = message[38]
          suiteId = (message[39 + sessionLength] << 8) | message[40 + sessionLength]
        } else if (message[0] === HS_SERVER_HELLO_DONE) {
          done = true
        }
      }
    }

    const suite = CIPHER_SUITES.find(candidate => candidate.id === suiteId)
    if (suite === undefined || serverRandom === null) {
      throw new Error(`tls: the device chose cipher suite 0x${suiteId.toString(16).padStart(4, "0")}`)
    }
    const keys = deriveClientKeys(suite, psk, clientRandom, serverRandom)

    const keyExchange = handshakeMessage(HS_CLIENT_KEY_EXCHANGE, new Uint8Array([0x00, 0x00]))
    transcript = concat(transcript, keyExchange)
    await write(socket, record(CT_HANDSHAKE, keyExchange))
    await write(socket, record(CT_CHANGE_CIPHER_SPEC, new Uint8Array([0x01])))
    const finished = handshakeMessage(HS_FINISHED,
      prf(suite, keys.master, "client finished", suite.transcriptHash(transcript), 12))
    transcript = concat(transcript, finished)
    await write(socket, record(CT_HANDSHAKE, sealRecord(keys, 0, CT_HANDSHAKE, finished)))

    for (;;) {
      const { type, payload } = await readRecord(reader)
      if (type === CT_ALERT) throw new Error(`tls: ${alertText(payload)} after our Finished — the pre-shared key was not accepted`)
      if (type === CT_CHANGE_CIPHER_SPEC) continue
      if (type !== CT_HANDSHAKE) throw new Error(`tls: expected the server Finished, got type ${type}`)
      const plain = openRecord(keys, 0, CT_HANDSHAKE, payload)
      if (plain[0] !== HS_FINISHED) throw new Error(`tls: expected Finished, got handshake type ${plain[0]}`)
      const expected = prf(suite, keys.master, "server finished", suite.transcriptHash(transcript), 12)
      if (!equal(plain.subarray(4), expected)) throw new Error("tls: the server Finished does not verify")
      return new TlsPskPipe(socket, reader, keys, 1, suite.name)
    }
  }

  send(data: Bytes): boolean {
    for (let at = 0; at < data.length; at += TLS_MAX_PLAINTEXT) {
      const chunk = data.subarray(at, at + TLS_MAX_PLAINTEXT)
      this.socket.write(record(CT_APPLICATION_DATA, sealRecord(this.keys, this.writeSeq, CT_APPLICATION_DATA, chunk)))
      this.writeSeq++
    }
    return this.socket.writableLength < QUEUE_LIMIT
  }

  onDrain(listener: () => void): void {
    this.socket.on("drain", listener)
  }

  async receive(): Promise<Bytes> {
    for (;;) {
      const { type, payload } = await readRecord(this.reader)
      if (type === CT_ALERT) throw new Error(`tls: ${alertText(payload)}`)
      if (type !== CT_APPLICATION_DATA) throw new Error(`tls: expected application data, got type ${type}`)
      const plain = openRecord(this.keys, this.readSeq, CT_APPLICATION_DATA, payload)
      this.readSeq++
      if (plain.length > 0) return plain
    }
  }

  destroy(): void {
    try { this.socket.destroy() } catch { }
  }
}
