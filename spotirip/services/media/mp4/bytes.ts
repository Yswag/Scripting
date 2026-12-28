export type Bytes = Uint8Array

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function concatBytes(...chunks: Bytes[]): Bytes {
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

export function encodeUtf8(text: string): Bytes {
  return encoder.encode(text)
}

export function decodeUtf8(bytes: Bytes): string {
  return decoder.decode(bytes)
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
  let current = typeof value === "bigint" ? value : BigInt(Math.trunc(value))
  const out = new Uint8Array(8)
  for (let index = 7; index >= 0; index -= 1) {
    out[index] = Number(current & 0xffn)
    current >>= 8n
  }
  return out
}

export function writeBe32(target: Bytes, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff
  target[offset + 1] = (value >>> 16) & 0xff
  target[offset + 2] = (value >>> 8) & 0xff
  target[offset + 3] = value & 0xff
}

export function writeBe64(target: Bytes, offset: number, value: number | bigint): void {
  target.set(be64(value), offset)
}
