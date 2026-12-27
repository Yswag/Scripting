import type { Bytes } from "../../util"
import { aesDecryptBlock, aesEncryptBlock, recoverAes128Key } from "./aes"
import { byte, linearApply, rotr32 } from "./mix"
import type { GsaKeyParameters, SecondaryCipherParameters } from "./parameters"
import { counterModuli, gsaHashInitialState, gsaHashRoundConstants, gsaKeyMixPositions } from "./tables"

type GsaHashState = [number, number, number, number, number, number, number, number]

function readBlockWord(bytes: Bytes, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

export function computeOtpMac(hashes: Bytes[], deviceKey: Bytes): Bytes {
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

export function decodeGsaSecondary(input: Bytes, parameters: SecondaryCipherParameters): Bytes {
  if (input.length === 0 || input.length % 16 !== 0) throw new Error("adi: GrandSlam secondary input needs complete AES blocks")
  const output = new Uint8Array(input.length)
  let previous: Bytes = parameters.iv.slice()
  for (let offset = 0; offset < input.length; offset += 16) {
    const block = input.slice(offset, offset + 16)
    const plaintext = aesDecryptBlock(parameters.key, block)
    for (let index = 0; index < 16; index += 1) {
      const value = byte(plaintext[index] ^ previous[index] ^ parameters.whitening[index])
      output[offset + index] = linearApply(parameters.outputMaps[index % 4], value)
    }
    previous = block
  }
  return output
}

export function mixGsaKeyState(input: Bytes): Bytes {
  const state = new Uint8Array(208)
  for (let index = 0; index < state.length; index += 1) state[index] = input[index] ^ 5
  let feedback = byte(state[207] + state[147] + state[8] + state[123])
  state[31] = byte(state[31] - feedback)
  for (const destination of gsaKeyMixPositions) {
    let value = state[destination]
    switch (feedback & 7) {
      case 3:
        value = byte(value - feedback)
        break
      case 5:
        value = byte(value + feedback)
        break
      case 6:
      case 7:
        value ^= feedback
        break
      default:
        break
    }
    state[destination] = value
    feedback = byte((feedback ^ value) + 0x6e)
  }
  for (let index = 0; index < state.length; index += 1) state[index] ^= 5
  return state
}

function decodeGsaFinalRoundKey(mixedState: Bytes, parameters: GsaKeyParameters["mixedKey"]): Bytes {
  const roundKey = new Uint8Array(16)
  for (let index = 0; index < roundKey.length; index += 1) {
    const sources = parameters.sources[index]
    for (const source of sources) {
      if (source >= mixedState.length) throw new Error("adi: GrandSlam key source exceeds the 208-byte state")
    }
    const mapped = byte(mixedState[sources[1]] ^ mixedState[sources[2]])
    roundKey[index] = parameters.offsets[index] ^ mixedState[sources[0]] ^ linearApply(parameters.mappedSources, mapped)
  }
  return roundKey
}

export function decodeGsaDeviceKey(opaqueState: Bytes, parameters: GsaKeyParameters): Bytes {
  const decoded = decodeGsaSecondary(opaqueState, parameters.secondaryCipher)
  const mixed = mixGsaKeyState(decoded.subarray(0, 208))
  return recoverAes128Key(decodeGsaFinalRoundKey(mixed, parameters.mixedKey))
}

function gsaHashRound(state: GsaHashState, message: number, constant: number): GsaHashState {
  const [a, b, c, d, e, f, g, h] = state
  const sigmaA = (rotr32(a, 2) + rotr32(a, 13) - rotr32(a, 22)) >>> 0
  const mixedAbc = ((a ^ b) - (a ^ c) - b - c) >>> 0
  const sigmaE = ((rotr32(e, 6) - rotr32(e, 11)) ^ rotr32(e, 25)) >>> 0
  const mixedEfg = (((((f + e) >>> 0) ^ e ^ g) >>> 0) + g) >>> 0
  const first = ((((h + sigmaE - mixedEfg + constant) >>> 0) ^ message) >>> 0)
  const second = (sigmaA ^ mixedAbc) >>> 0
  return [(first + second) >>> 0, a, b, c, (d + first) >>> 0, e, f, g]
}

function gsaHashScheduleWord(oldest: number, previousFifteen: number, previousSeven: number, previousTwo: number): number {
  const first = (rotr32(previousFifteen, 7) - rotr32(previousFifteen, 18) - (previousFifteen >>> 3)) >>> 0
  const second = (((rotr32(previousTwo, 17) ^ rotr32(previousTwo, 19)) >>> 0) + (previousTwo >>> 10)) >>> 0
  return ((((first - second - previousSeven) >>> 0) ^ oldest) >>> 0)
}

function gsaHashCompress(initial: GsaHashState, block: Bytes): GsaHashState {
  const schedule = new Array<number>(64)
  for (let index = 0; index < 16; index += 1) schedule[index] = readBlockWord(block, index * 4)
  for (let index = 16; index < 64; index += 1) {
    schedule[index] = gsaHashScheduleWord(schedule[index - 16], schedule[index - 15], schedule[index - 7], schedule[index - 2])
  }
  let state: GsaHashState = initial
  for (let index = 0; index < 64; index += 1) {
    state = gsaHashRound(state, schedule[index], gsaHashRoundConstants[index])
  }
  return [
    (state[0] - initial[0]) >>> 0,
    (state[1] + initial[1]) >>> 0,
    (state[2] ^ initial[2]) >>> 0,
    (state[3] ^ initial[3]) >>> 0,
    (state[4] - initial[4]) >>> 0,
    (state[5] - initial[5]) >>> 0,
    (state[6] - initial[6]) >>> 0,
    (state[7] + initial[7]) >>> 0,
  ]
}

function gsaHash(message: Bytes): Bytes {
  const initial = gsaHashInitialState as GsaHashState
  let state: GsaHashState = [...initial] as GsaHashState
  const complete = message.length - (message.length % 64)
  for (let offset = 0; offset < complete; offset += 64) {
    state = gsaHashCompress(state, message.subarray(offset, offset + 64))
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
    state = gsaHashCompress(state, tail.subarray(offset, offset + 64))
  }
  const digest = new Uint8Array(32)
  for (let index = 0; index < 8; index += 1) {
    for (let index2 = 0; index2 < 4; index2 += 1) {
      digest[index * 4 + index2] = (state[index] >>> (24 - index2 * 8)) & 0xff
    }
  }
  return digest
}

export function expandArithmeticDigest(digest: Bytes): Bytes {
  const expanded = new Uint8Array(64)
  for (let index = 0; index < 64; index += 1) {
    const left = (5 * index + 7) % 32
    const right = (5 * index * index + 9) % 32
    expanded[index] = digest[left] ^ byte(digest[right] + 42)
  }
  return expanded
}

export function counterMessage(seed: Bytes, counter: number): Bytes {
  const message = new Uint8Array(55)
  for (let index = 0; index < counterModuli.length; index += 1) {
    const remainder = (counter % counterModuli[index]) >>> 0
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

export function generateGsaOtp(seed: Bytes, counter: number, deviceKey: Bytes): Bytes {
  const seedHash = gsaHash(seed)
  const expandedHash = gsaHash(expandArithmeticDigest(seedHash))
  const counterHash = gsaHash(counterMessage(seed, counter))
  return computeOtpMac([seedHash, expandedHash, counterHash], deviceKey)
}
