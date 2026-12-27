import type { Bytes } from "../../util"
import { fromHex } from "../../util"
import { aesDecryptBlock, recoverAes128Key } from "./aes"
import { byte, linearApply, rotr32 } from "./mix"
import { computeOtpMac, counterMessage, expandArithmeticDigest } from "./otp"
import type { SecondaryCipherParameters } from "./parameters"
import {
  macHashInitialState,
  macHashRoundConstants,
  macKeyMap,
  macKeyOffsets,
  macKeySources,
  macMixingPositions,
  macSecondaryCipher,
} from "./tables"

type MacHashState = [number, number, number, number, number, number, number, number]

const cipher: SecondaryCipherParameters = (() => {
  const data = fromHex(macSecondaryCipher)
  return {
    key: data.subarray(0, 16),
    iv: data.subarray(16, 32),
    whitening: data.subarray(32, 48),
    outputMaps: [0, 1, 2, 3].map(index => data.subarray(48 + index * 8, 56 + index * 8)),
  }
})()
const keyOffsets = fromHex(macKeyOffsets)
const keyMap = fromHex(macKeyMap)

function readBlockWord(bytes: Bytes, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

export function decodeMacSecondary(input: Bytes): Bytes {
  if (input.length === 0 || input.length % 16 !== 0) throw new Error("adi: Mac secondary input needs complete AES blocks")
  const output = new Uint8Array(input.length)
  let previous: Bytes = cipher.iv.slice()
  for (let offset = 0; offset < input.length; offset += 16) {
    const block = input.slice(offset, offset + 16)
    const plaintext = aesDecryptBlock(cipher.key, block)
    for (let index = 0; index < 16; index += 1) {
      const value = byte(plaintext[index] ^ previous[index] ^ cipher.whitening[index])
      output[offset + index] = linearApply(cipher.outputMaps[index % 4], value)
    }
    previous = block
  }
  return output
}

export function mixMacKeyState(input: Bytes): Bytes {
  const state = new Uint8Array(400)
  for (let index = 0; index < state.length; index += 1) state[index] = input[index] ^ 0x4d
  let feedback = byte(state[14] + state[292] + state[290] + state[319])
  state[108] = byte(state[108] - feedback)
  for (const destination of macMixingPositions) {
    let value = state[destination]
    switch (feedback & 7) {
      case 0:
        value = byte(value - feedback)
        break
      case 1:
        value = byte(value + feedback)
        break
      case 2:
      case 3:
        value ^= feedback
        break
      default:
        break
    }
    state[destination] = value
    feedback = byte((feedback ^ value) + 0x12)
  }
  for (let index = 0; index < state.length; index += 1) state[index] ^= 0x4d
  return state
}

function decodeMacFinalRoundKey(mixedState: Bytes): Bytes {
  const key = new Uint8Array(16)
  for (let index = 0; index < key.length; index += 1) {
    const base = index * 4
    const sources = [macKeySources[base], macKeySources[base + 1], macKeySources[base + 2], macKeySources[base + 3]]
    for (const source of sources) {
      if (source >= mixedState.length) throw new Error("adi: Mac key source exceeds the 400-byte state")
    }
    const encoded = byte(mixedState[sources[1]] ^ mixedState[sources[2]] ^ mixedState[sources[3]])
    key[index] = byte(keyOffsets[index] ^ mixedState[sources[0]] ^ linearApply(keyMap, encoded))
  }
  return key
}

export function decodeMacDeviceKey(opaqueState: Bytes): Bytes {
  const decoded = decodeMacSecondary(opaqueState)
  const mixed = mixMacKeyState(decoded.subarray(0, 400))
  return recoverAes128Key(decodeMacFinalRoundKey(mixed))
}

function macHashRound(state: MacHashState, message: number, constant: number): MacHashState {
  const [a, b, c, d, e, f, g, h] = state
  const sigmaE = (rotr32(e, 6) - rotr32(e, 11) + rotr32(e, 25)) >>> 0
  const first = (((sigmaE ^ h) + 2 * g - e - (f ^ e) + constant - message) >>> 0)
  const mixedAbc = ((a ^ b) - (a ^ c) + c - b) >>> 0
  const second = ((rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) ^ mixedAbc) >>> 0
  return [(first + second) >>> 0, a, b, c, (d + first) >>> 0, e, f, g]
}

function macHashScheduleWord(oldest: number, previousFifteen: number, previousSeven: number, previousTwo: number): number {
  const first = ((((rotr32(previousFifteen, 7) ^ rotr32(previousFifteen, 18)) >>> 0) - (previousFifteen >>> 3)) >>> 0)
  const second = ((rotr32(previousTwo, 17) ^ rotr32(previousTwo, 19) ^ (previousTwo >>> 10)) >>> 0)
  return (((((first ^ previousSeven) ^ second) >>> 0) + oldest) >>> 0)
}

function macHashCompress(initial: MacHashState, block: Bytes): MacHashState {
  const schedule = new Array<number>(64)
  for (let index = 0; index < 16; index += 1) schedule[index] = readBlockWord(block, index * 4)
  for (let index = 16; index < 64; index += 1) {
    schedule[index] = macHashScheduleWord(schedule[index - 16], schedule[index - 15], schedule[index - 7], schedule[index - 2])
  }
  let state: MacHashState = initial
  for (let index = 0; index < 64; index += 1) {
    state = macHashRound(state, schedule[index], macHashRoundConstants[index])
  }
  return [
    (state[0] - initial[0]) >>> 0,
    (state[1] ^ initial[1]) >>> 0,
    (state[2] - initial[2]) >>> 0,
    (state[3] ^ initial[3]) >>> 0,
    (state[4] + initial[4]) >>> 0,
    (state[5] ^ initial[5]) >>> 0,
    (state[6] - initial[6]) >>> 0,
    (state[7] - initial[7]) >>> 0,
  ]
}

function macHash(message: Bytes): Bytes {
  const initial = macHashInitialState as MacHashState
  let state: MacHashState = [...initial] as MacHashState
  const complete = message.length - (message.length % 64)
  for (let offset = 0; offset < complete; offset += 64) {
    state = macHashCompress(state, message.subarray(offset, offset + 64))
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
    state = macHashCompress(state, tail.subarray(offset, offset + 64))
  }
  const digest = new Uint8Array(32)
  for (let index = 0; index < 8; index += 1) {
    for (let index2 = 0; index2 < 4; index2 += 1) {
      digest[index * 4 + index2] = (state[index] >>> (24 - index2 * 8)) & 0xff
    }
  }
  return digest
}

export function generateMacOtp(seed: Bytes, counter: number, deviceKey: Bytes): Bytes {
  const seedHash = macHash(seed)
  const expandedHash = macHash(expandArithmeticDigest(seedHash))
  const counterHash = macHash(counterMessage(seed, counter))
  return computeOtpMac([seedHash, expandedHash, counterHash], deviceKey)
}
