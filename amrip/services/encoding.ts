export type Bytes = Uint8Array

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function concatBytes(...chunks: Bytes[]): Bytes {
  return joinBytes(chunks)
}

export function joinBytes(chunks: Bytes[]): Bytes {
  let length = 0
  for (const chunk of chunks) length += chunk.length
  const out = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

export function bytesEqual(left: Bytes, right: Bytes): boolean {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false
  return true
}

export function encodeUtf8(text: string): Bytes {
  return encoder.encode(text)
}

export function decodeUtf8(bytes: Bytes): string {
  return decoder.decode(bytes)
}

export function toBase64(bytes: Bytes): string {
  let out = ""
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]
    const second = index + 1 < bytes.length ? bytes[index + 1] : 0
    const third = index + 2 < bytes.length ? bytes[index + 2] : 0
    out += BASE64_ALPHABET[first >> 2]
    out += BASE64_ALPHABET[((first & 3) << 4) | (second >> 4)]
    out += index + 1 < bytes.length ? BASE64_ALPHABET[((second & 15) << 2) | (third >> 6)] : "="
    out += index + 2 < bytes.length ? BASE64_ALPHABET[third & 63] : "="
  }
  return out
}

export function fromBase64(text: string): Bytes {
  const clean = text.replace(/\s+/g, "").replace(/=+$/, "")
  const out = new Uint8Array(Math.floor(clean.length * 3 / 4))
  let buffer = 0
  let bits = 0
  let index = 0
  for (const character of clean) {
    const value = BASE64_ALPHABET.indexOf(character)
    if (value < 0) throw new Error("encoding: invalid base64")
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[index++] = (buffer >> bits) & 0xff
    }
    buffer &= (1 << bits) - 1
  }
  return out
}

export function toHex(bytes: Bytes): string {
  return [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("")
}

export function fromHex(hex: string): Bytes {
  const out = new Uint8Array(hex.length / 2)
  for (let index = 0; index < out.length; index += 1) out[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  return out
}

export function randomBytes(count: number): Bytes {
  const out = new Uint8Array(count)
  ;(globalThis as any).crypto.getRandomValues(out)
  return out
}

const ENTITIES: { [name: string]: string } = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  nbsp: "\u00a0",
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z]+);/g, (match: string, body: string): string => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const value = parseInt(body.slice(2), 16)
      return Number.isFinite(value) && value <= 0x10ffff ? String.fromCodePoint(value) : match
    }
    if (body.startsWith("#")) {
      const value = parseInt(body.slice(1), 10)
      return Number.isFinite(value) && value <= 0x10ffff ? String.fromCodePoint(value) : match
    }
    return ENTITIES[body] ?? match
  })
}

export function asciiBytes(text: string): Bytes {
  const out = new Uint8Array(text.length)
  for (let index = 0; index < text.length; index += 1) out[index] = text.charCodeAt(index) & 0xff
  return out
}

export function be16(value: number): Bytes {
  return new Uint8Array([(value >>> 8) & 0xff, value & 0xff])
}

export function be32(value: number): Bytes {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff])
}

export function be64(value: number | bigint): Bytes {
  return bigIntToBytes(typeof value === "bigint" ? value : BigInt(Math.trunc(value)), 8)
}

export function writeBe32(view: Bytes, offset: number, value: number): void {
  view.set(be32(value), offset)
}

export function writeBe64(view: Bytes, offset: number, value: number | bigint): void {
  view.set(be64(value), offset)
}

export function bytesToBigInt(bytes: Bytes): bigint {
  let value = 0n
  for (const byte of bytes) value = (value << 8n) | BigInt(byte)
  return value
}

export function bigIntToBytes(value: bigint, length: number): Bytes {
  const out = new Uint8Array(length)
  let current = value
  for (let index = length - 1; index >= 0; index -= 1) {
    out[index] = Number(current & 0xffn)
    current >>= 8n
  }
  return out
}
