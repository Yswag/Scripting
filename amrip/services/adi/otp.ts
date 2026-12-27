import type { Bytes } from "../encoding"
import { fromHex } from "../encoding"
import { aesDecryptBlock, aesEncryptBlock, recoverAes128Key } from "./aes"
import { byte, linearApply, rotr32 } from "./mix"
import type { SecondaryCipherParameters } from "./parameters"
import {
  arithmeticHashInitialState,
  arithmeticHashRoundConstants,
  decodedKeyOffsets,
  encodedKeyOffsets,
  keyOutputMaps,
  matrixCodecs,
  storeModuli,
  storeWordMask,
} from "./tables"

const wordMask = fromHex(storeWordMask)
const keyOffsetsIn = fromHex(encodedKeyOffsets)
const keyOffsetsOut = fromHex(decodedKeyOffsets)

function readBlockWord(bytes: Bytes, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

function computeOtpMac(hashes: Bytes[], deviceKey: Bytes): Bytes {
  let state: Bytes = new Uint8Array(16)
  for (const hash of hashes) {
    for (let offset = 0; offset < hash.length; offset += 16) {
      const block = new Uint8Array(16)
      for (let index = 0; index < 16; index += 1) block[index] = state[index] ^ hash[offset + index]
      state = aesEncryptBlock(deviceKey, block)
    }
  }
  return state
}

export function decodeStoreSecondary(input: Bytes, parameters: SecondaryCipherParameters): Bytes {
  if (input.length % 16 !== 0) throw new Error("adi: secondary cipher input is not block aligned")
  const output = new Uint8Array(input.length)
  let previous: Bytes = parameters.iv.slice()
  for (let offset = 0; offset < input.length; offset += 16) {
    const ciphertext = input.slice(offset, offset + 16)
    const plaintext = aesDecryptBlock(parameters.key, ciphertext)
    for (let index = 0; index < 16; index += 1) {
      const decoded = plaintext[index] ^ previous[index] ^ parameters.whitening[index]
      output[offset + (index ^ 3)] = linearApply(parameters.outputMaps[index % 4], decoded)
    }
    previous = ciphertext
  }
  return output
}

interface AffineByteMap {
  offset: number
  linear: number[]
}

function decodeStoreByteMaps(parameters: Bytes): AffineByteMap[] {
  const result: AffineByteMap[] = []
  for (let index = 0; index < 8; index += 1) {
    const codec = matrixCodecs[index]
    const linear = codec.basisOffset.slice()
    for (const column of codec.columns) {
      const image = linearApply(column.columnMap, parameters[column.sourceByte])
      for (let bit = 0; bit < 8; bit += 1) {
        if (column.rowMask & (1 << bit)) linear[bit] ^= image
      }
    }
    result.push({ offset: codec.offset, linear })
  }
  return result
}

export function decodeStoreDeviceKey(secondary: Bytes): Bytes {
  const maps = decodeStoreByteMaps(secondary.subarray(208, 272))
  const finalRoundKey = new Uint8Array(16)
  for (let index = 0; index < 16; index += 1) {
    const position = 160 + index
    const encoded = byte(
      secondary[position] ^ secondary[176 + (position % 32)] ^ wordMask[index % 4] ^ keyOffsetsIn[index],
    )
    const intermediate = linearApply(maps[index % 4].linear, encoded)
    finalRoundKey[index ^ 3] = linearApply(keyOutputMaps[index % 4], intermediate) ^ keyOffsetsOut[index]
  }
  return recoverAes128Key(finalRoundKey)
}

type ArithmeticHashState = [number, number, number, number, number, number, number, number]

function arithmeticHashRound(
  state: ArithmeticHashState,
  messageWord: number,
  roundConstant: number,
): ArithmeticHashState {
  const [a, b, c, d, e, f, g, h] = state
  const first =
    (h +
      rotr32(e, 25) +
      (rotr32(e, 6) ^ rotr32(e, 11)) +
      2 * g +
      e +
      (f ^ e) +
      messageWord +
      roundConstant) >>>
    0
  const second = (c - a - (a ^ c) + 2 * b + rotr32(a, 2) - rotr32(a, 13) - rotr32(a, 22)) >>> 0
  return [(first + second) >>> 0, a, b, c, (d + first) >>> 0, e, f, g]
}

function arithmeticHashScheduleWord(
  oldest: number,
  previousFifteen: number,
  previousSeven: number,
  previousTwo: number,
): number {
  const first = (rotr32(previousFifteen, 7) + rotr32(previousFifteen, 18) - (previousFifteen >>> 3)) >>> 0
  const second = (rotr32(previousTwo, 17) - rotr32(previousTwo, 19) - (previousTwo >>> 10)) >>> 0
  return (previousSeven - oldest + (first ^ second)) >>> 0
}

function arithmeticHashCompress(initial: ArithmeticHashState, block: Bytes): ArithmeticHashState {
  const schedule = new Array<number>(64)
  for (let index = 0; index < 16; index += 1) schedule[index] = readBlockWord(block, index * 4)
  for (let index = 16; index < 64; index += 1) {
    schedule[index] = arithmeticHashScheduleWord(
      schedule[index - 16],
      schedule[index - 15],
      schedule[index - 7],
      schedule[index - 2],
    )
  }
  let state: ArithmeticHashState = initial
  for (let index = 0; index < 64; index += 1) {
    state = arithmeticHashRound(state, schedule[index], arithmeticHashRoundConstants[index])
  }
  return [
    (state[0] - initial[0]) >>> 0,
    (state[1] - initial[1]) >>> 0,
    (state[2] - initial[2]) >>> 0,
    (state[3] + initial[3]) >>> 0,
    (state[4] - initial[4]) >>> 0,
    (state[5] + initial[5]) >>> 0,
    (state[6] ^ initial[6]) >>> 0,
    (state[7] ^ initial[7]) >>> 0,
  ]
}

function arithmeticHash(message: Bytes): Bytes {
  const initial = arithmeticHashInitialState as ArithmeticHashState
  let state: ArithmeticHashState = [...initial] as ArithmeticHashState
  const complete = message.length - (message.length % 64)
  for (let offset = 0; offset < complete; offset += 64) {
    state = arithmeticHashCompress(state, message.subarray(offset, offset + 64))
  }
  const tail = new Uint8Array(128)
  const remaining = message.length - complete
  for (let index = 0; index < remaining; index += 1) tail[index] = message[complete + index]
  tail[remaining] = 0x80
  const padded = remaining < 56 ? 64 : 128
  const bitLength = BigInt(message.length) * 8n
  for (let index = 0; index < 8; index += 1) {
    tail[padded - 1 - index] = Number((bitLength >> BigInt(index * 8)) & 0xffn)
  }
  for (let offset = 0; offset < padded; offset += 64) {
    state = arithmeticHashCompress(state, tail.subarray(offset, offset + 64))
  }
  const digest = new Uint8Array(32)
  for (let index = 0; index < 8; index += 1) {
    for (let index2 = 0; index2 < 4; index2 += 1) {
      digest[index * 4 + index2] = (state[index] >>> (24 - index2 * 8)) & 0xff
    }
  }
  return digest
}

function expandArithmeticDigest(digest: Bytes): Bytes {
  const expanded = new Uint8Array(64)
  for (let index = 0; index < 64; index += 1) {
    const left = (5 * index + 7) % 32
    const right = (5 * index * index + 9) % 32
    expanded[index] = digest[left] ^ byte(digest[right] + 42)
  }
  return expanded
}

function storeCounterMessage(seed: Bytes, counter: number): Bytes {
  const message = new Uint8Array(55)
  for (let index = 0; index < storeModuli.length; index += 1) {
    const remainder = (counter % storeModuli[index]) >>> 0
    message[index * 2] = (remainder >>> 8) & 0xff
    message[index * 2 + 1] = remainder & 0xff
  }
  let rolling = 0x6b532d89
  for (let index = 0; index < seed.length * 3; index += 1) {
    const destination = (index + 7) % 55
    const mixed = byte((rolling ^ 0x1a) + seed[(index * 2 + 1) % seed.length])
    message[destination] ^= mixed
    rolling = (rolling ^ Math.imul(message[destination], 0x5d809044)) >>> 0
  }
  return message
}

function deriveStoreHashMaterial(seed: Bytes, counter: number): Bytes[] {
  const seedHash = arithmeticHash(seed)
  const expanded = expandArithmeticDigest(seedHash)
  const counterMessage = storeCounterMessage(seed, counter)
  return [seedHash, arithmeticHash(expanded), arithmeticHash(counterMessage)]
}

export function generateStoreOtp(seed: Bytes, counter: number, deviceKey: Bytes): Bytes {
  return computeOtpMac(deriveStoreHashMaterial(seed, counter), deviceKey)
}
