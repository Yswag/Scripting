import type { Bytes } from "./encoding"

function nodeCrypto(): any {
  return require("node:crypto")
}

function digest(algorithm: string, parts: Bytes[]): Bytes {
  const hash = nodeCrypto().createHash(algorithm)
  for (const part of parts) hash.update(Buffer.from(part))
  return new Uint8Array(hash.digest())
}

export function sha1(...parts: Bytes[]): Bytes {
  return digest("sha1", parts)
}

export function sha256(...parts: Bytes[]): Bytes {
  return digest("sha256", parts)
}

export function hmacSha1(key: Bytes, data: Bytes): Bytes {
  return new Uint8Array(nodeCrypto().createHmac("sha1", Buffer.from(key)).update(Buffer.from(data)).digest())
}

export function md5(...parts: Bytes[]): Bytes {
  return digest("md5", parts)
}

function checkAes(key: Bytes, data: Bytes, iv?: Bytes): void {
  if (key.length !== 16) throw new Error(`crypto: AES-128 key must be 16 bytes, got ${key.length}`)
  if (iv !== undefined && iv.length !== 16) throw new Error(`crypto: AES IV must be 16 bytes, got ${iv.length}`)
  if (data.length === 0 || data.length % 16 !== 0) throw new Error("crypto: AES data must be a positive multiple of 16 bytes")
}

function runCipher(cipher: any, data: Bytes): Bytes {
  cipher.setAutoPadding(false)
  return new Uint8Array(Buffer.concat([cipher.update(Buffer.from(data)), cipher.final()]))
}

export function aes128EcbEncrypt(key: Bytes, data: Bytes): Bytes {
  checkAes(key, data)
  return runCipher(nodeCrypto().createCipheriv("aes-128-ecb", Buffer.from(key), Buffer.alloc(0)), data)
}

export function aes128EcbDecrypt(key: Bytes, data: Bytes): Bytes {
  checkAes(key, data)
  return runCipher(nodeCrypto().createDecipheriv("aes-128-ecb", Buffer.from(key), Buffer.alloc(0)), data)
}

export function aes128CbcEncrypt(key: Bytes, iv: Bytes, data: Bytes): Bytes {
  checkAes(key, data, iv)
  return runCipher(nodeCrypto().createCipheriv("aes-128-cbc", Buffer.from(key), Buffer.from(iv)), data)
}

export function aes128CbcDecrypt(key: Bytes, iv: Bytes, data: Bytes): Bytes {
  checkAes(key, data, iv)
  return runCipher(nodeCrypto().createDecipheriv("aes-128-cbc", Buffer.from(key), Buffer.from(iv)), data)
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
