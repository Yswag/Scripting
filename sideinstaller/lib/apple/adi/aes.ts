import type { Bytes } from "../../util"

function gfMultiply(left: number, right: number): number {
  let result = 0
  let value = left
  let remainder = right
  while (remainder !== 0) {
    if (remainder & 1) result ^= value
    const high = (value & 0x80) !== 0
    value = (value << 1) & 0xff
    if (high) value ^= 0x1b
    remainder >>= 1
  }
  return result
}

function gfInverse(value: number): number {
  let inverse = value === 0 ? 0 : 1
  let power = value
  for (let exponent = 254; exponent !== 0; exponent >>= 1) {
    if (exponent & 1) inverse = gfMultiply(inverse, power)
    power = gfMultiply(power, power)
  }
  return inverse
}

function substituteByte(value: number): number {
  const inverse = gfInverse(value)
  let result = inverse ^ 0x63
  for (let rotation = 1; rotation < 5; rotation += 1) {
    result ^= ((inverse << rotation) | (inverse >> (8 - rotation))) & 0xff
  }
  return result
}

const S_BOX: Bytes = (() => {
  const table = new Uint8Array(256)
  for (let value = 0; value < 256; value += 1) table[value] = substituteByte(value)
  return table
})()

export function expandAes128Key(key: Bytes): Bytes {
  const schedule = new Uint8Array(176)
  schedule.set(key, 0)
  let roundConstant = 1
  for (let round = 1; round < 11; round += 1) {
    const previous = (round - 1) * 16
    const offset = round * 16
    const transformed = [
      S_BOX[schedule[previous + 13]] ^ roundConstant,
      S_BOX[schedule[previous + 14]],
      S_BOX[schedule[previous + 15]],
      S_BOX[schedule[previous + 12]],
    ]
    for (let index = 0; index < 16; index += 1) {
      const word = index < 4 ? transformed[index] : schedule[offset + index - 4]
      schedule[offset + index] = schedule[previous + index] ^ word
    }
    roundConstant = gfMultiply(roundConstant, 2)
  }
  return schedule
}

export function recoverAes128Key(roundKey: Bytes): Bytes {
  const roundConstants = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]
  let current = roundKey.slice()
  for (let round = roundConstants.length; round !== 0; round -= 1) {
    const previous = new Uint8Array(16)
    for (let index = 4; index < 16; index += 1) previous[index] = current[index] ^ current[index - 4]
    const transformed = [
      S_BOX[previous[13]] ^ roundConstants[round - 1],
      S_BOX[previous[14]],
      S_BOX[previous[15]],
      S_BOX[previous[12]],
    ]
    for (let index = 0; index < 4; index += 1) previous[index] = current[index] ^ transformed[index]
    current = previous
  }
  return current
}

export function aesEncryptBlock(key: Bytes, block: Bytes): Bytes {
  const Crypto: any = (globalThis as any).Crypto
  const D: any = (globalThis as any).Data
  const out = Crypto.encryptAESECB(D.fromUint8Array(block), D.fromUint8Array(key))
  if (out === null) throw new Error("adi: AES-128 encryption failed")
  return new Uint8Array(out.toUint8Array())
}

export function aesDecryptBlock(key: Bytes, block: Bytes): Bytes {
  const Crypto: any = (globalThis as any).Crypto
  const D: any = (globalThis as any).Data
  const out = Crypto.decryptAESECB(D.fromUint8Array(block), D.fromUint8Array(key))
  if (out === null) throw new Error("adi: AES-128 decryption failed")
  return new Uint8Array(out.toUint8Array())
}
