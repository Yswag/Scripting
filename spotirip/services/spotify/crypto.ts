export type Bytes = Uint8Array

function nodeCrypto(): any {
  return require("node:crypto")
}

export function sha1(...parts: Bytes[]): Bytes {
  const hash = nodeCrypto().createHash("sha1")
  for (const part of parts) hash.update(Buffer.from(part))
  return new Uint8Array(hash.digest())
}

export function hmacSha1(key: Bytes, data: Bytes): Bytes {
  return new Uint8Array(nodeCrypto().createHmac("sha1", Buffer.from(key)).update(Buffer.from(data)).digest())
}

export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n
  let value = base % modulus
  let power = exponent
  while (power > 0n) {
    if (power & 1n) result = (result * value) % modulus
    value = (value * value) % modulus
    power >>= 1n
  }
  return result
}

export function randomBytes(count: number): Bytes {
  const out = new Uint8Array(count)
  ;(globalThis as any).crypto.getRandomValues(out)
  return out
}

export function bytesToHex(bytes: Bytes): string {
  let text = ""
  for (let index = 0; index < bytes.length; index += 1) text += bytes[index].toString(16).padStart(2, "0")
  return text
}

export function hexToBytes(hex: string): Bytes {
  const out = new Uint8Array(hex.length / 2)
  for (let index = 0; index < out.length; index += 1) out[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  return out
}

export function bytesToBigInt(bytes: Bytes): bigint {
  let value = 0n
  for (let index = 0; index < bytes.length; index += 1) value = (value << 8n) | BigInt(bytes[index])
  return value
}

export function bigIntToBytesMinimal(value: bigint): Bytes {
  if (value <= 0n) return new Uint8Array(0)
  let hex = value.toString(16)
  if (hex.length % 2 === 1) hex = "0" + hex
  return hexToBytes(hex)
}

export function bigIntToBytesFixed(value: bigint, size: number): Bytes {
  const out = new Uint8Array(size)
  let current = value
  for (let index = size - 1; index >= 0; index -= 1) {
    out[index] = Number(current & 0xffn)
    current >>= 8n
  }
  return out
}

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

export function asciiBytes(text: string): Bytes {
  const out = new Uint8Array(text.length)
  for (let index = 0; index < text.length; index += 1) out[index] = text.charCodeAt(index) & 0xff
  return out
}

export function bytesEqual(left: Bytes, right: Bytes): boolean {
  if (left.length !== right.length) return false
  let diff = 0
  for (let index = 0; index < left.length; index += 1) diff |= left[index] ^ right[index]
  return diff === 0
}
