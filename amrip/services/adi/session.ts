import type { Bytes } from "../encoding"
import { randomBytes } from "../encoding"
import { sha1, sha256 } from "../crypto"
import { aesDecryptBlock, aesEncryptBlock, expandAes128Key } from "./aes"
import { adjustHardwareMixer, adjustHardwareSeed } from "./adjust"
import { byte, linearApply, rotl8 } from "./mix"
import {
  end,
  request,
  type ProvisioningCipherParameters,
  type ProvisioningEndPacketParameters,
  type ProvisioningRequestParameters,
  type ResponseKeyParameters,
} from "./parameters"
import { STORE_PROFILE, type StateBody } from "./state"

function writeBeWord(target: Bytes, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff
  target[offset + 1] = (value >>> 16) & 0xff
  target[offset + 2] = (value >>> 8) & 0xff
  target[offset + 3] = value & 0xff
}

function readBeWord(bytes: Bytes, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

function randomNonzero(count: number): Bytes {
  const out = new Uint8Array(count)
  let filled = 0
  while (filled < count) {
    const chunk = randomBytes(count * 2)
    for (const value of chunk) {
      if (value === 0) continue
      out[filled] = value
      filled += 1
      if (filled === count) break
    }
  }
  return out
}

function takeSelectorEntropy(random: Bytes): Bytes {
  const out = new Uint8Array(32)
  let accepted = 0
  for (const value of random) {
    if (value === 0) continue
    out[accepted] = value
    accepted += 1
    if (accepted === 32) return out
  }
  throw new Error("adi: provisioning selector needs 32 nonzero random bytes")
}

function encryptProvisioningInput(input: Bytes, parameters: ProvisioningCipherParameters): Bytes {
  const output = new Uint8Array(32)
  let previous: Bytes = parameters.iv.slice()
  for (let offset = 0; offset < 32; offset += 16) {
    const block = new Uint8Array(16)
    for (let index = 0; index < 16; index += 1) {
      block[index] = input[offset + index] ^ parameters.inputMask[index] ^ previous[index]
    }
    previous = aesEncryptBlock(parameters.key, block)
    output.set(previous, offset)
  }
  return output
}

function makeProvisioningSelectorInput(random: Bytes, source: { key: Bytes; iv: Bytes }, mask: Bytes): Bytes {
  const output = encryptProvisioningInput(random, { key: source.key, iv: source.iv, inputMask: new Uint8Array(16) })
  for (let index = 0; index < 32; index += 1) output[index] ^= mask[index % 16]
  return output
}

function makeProvisioningHardwareSeed(hardwareHash: Bytes, parameters: Bytes): Bytes {
  let lengthSum = 43
  for (let index = 0; index < 146; index += 1) {
    lengthSum = (lengthSum + 14 * (hardwareHash[index % hardwareHash.length] % 177)) % 177
  }
  const output = new Uint8Array(80 + lengthSum).fill(0xe5)
  const state = new Uint8Array(384)
  for (let index = 0; index < state.length; index += 1) state[index] = hardwareHash[index % hardwareHash.length]
  const previousIndex = (index: number, distance: number, size: number): number =>
    (index + size - (distance % size)) % size
  for (let index = 0; index < 1536; index += 1) {
    const first = state[previousIndex(index, 13, state.length)]
    const second = state[previousIndex(index, 57, state.length)]
    const third = state[previousIndex(index, 155, state.length)]
    state[index % state.length] = byte(
      (state[index % state.length] ^ rotl8(first, 3)) + rotl8(second, 5) - rotl8(third, 7),
    )
  }
  adjustHardwareSeed(state, output, parameters)
  for (let index = 0; index < state.length; index += 1) output[index % output.length] ^= state[index]
  for (let index = 0; index < 256; index += 1) {
    const first = output[previousIndex(index, 7, output.length)]
    const second = output[previousIndex(index, 37, output.length)]
    const third = output[previousIndex(index, 177, output.length)]
    output[index % output.length] ^= rotl8(first, 1) ^ rotl8(second, 6) ^ rotl8(third, 5)
  }
  for (let index = 0; index < output.length; index += 1) output[index] = byte(output[index] - 0x92)
  return output
}

function mixProvisioningHardwareSeed(input: Bytes, parameters: Bytes): Bytes {
  if (input.length < 80 || input.length > 256) throw new Error("adi: provisioning hardware seed size")
  let lengthSum = 11
  for (let index = 0; index < input.length + 172; index += 1) {
    const decoded = byte(input[index % input.length] + 0x92)
    lengthSum = (lengthSum + 34 * (decoded % 41)) % 41
  }
  const output = new Uint8Array(20 + lengthSum).fill(0x87)
  const state = new Uint8Array(384)
  for (let index = 0; index < state.length; index += 1) state[index] = byte(input[index % input.length] + 0x92)
  const wrappedIndex = (index: number, distance: number, size: number): number =>
    ((index - distance) >>> 0) % size
  for (let index = 0; index < 1536; index += 1) {
    const first = state[wrappedIndex(index, 13, state.length)]
    const second = state[wrappedIndex(index, 57, state.length)]
    const third = state[wrappedIndex(index, 155, state.length)]
    state[index % state.length] = byte(
      (state[index % state.length] ^ rotl8(first, 3)) + rotl8(second, 5) - rotl8(third, 7),
    )
  }
  adjustHardwareMixer(state, output, parameters)
  for (let index = 0; index < state.length; index += 1) output[index % output.length] ^= state[index]
  for (let index = 0; index < 256; index += 1) {
    const first = output[wrappedIndex(index, 7, output.length)]
    const second = output[wrappedIndex(index, 37, output.length)]
    const third = output[wrappedIndex(index, 177, output.length)]
    output[index % output.length] ^= rotl8(first, 1) ^ rotl8(second, 6) ^ rotl8(third, 5)
  }
  return output
}

function makeProvisioningHardwareDigest(hardwareHash: Bytes, parameters: Bytes): Bytes {
  const seed = makeProvisioningHardwareSeed(hardwareHash, parameters.subarray(0, 128))
  const message = mixProvisioningHardwareSeed(seed, parameters.subarray(128, 256))
  return sha1(message)
}

function makeProvisioningHardwareTag(hardwareHash: Bytes, parameters: Bytes): Bytes {
  const tag = makeProvisioningHardwareDigest(hardwareHash, parameters.subarray(0, 256))
  const encrypted = aesEncryptBlock(parameters.subarray(256, 272), tag.subarray(0, 16))
  tag.set(encrypted, 0)
  return tag
}

interface ProvisioningBodyEntropy {
  sessionRandom: Bytes
  firstNonce: Bytes
  secondNonce: Bytes
  padding: Bytes
}

interface ProvisioningEntropy {
  selector: Bytes
  body: Bytes
  nonce: Bytes
}

function randomProvisioningEntropy(): ProvisioningEntropy {
  return { selector: randomNonzero(32), body: randomNonzero(84), nonce: randomNonzero(16) }
}

function makeProvisioningBody(
  encryptedMaterial: Bytes,
  deviceTag: Bytes,
  entropy: ProvisioningBodyEntropy,
  dsid: bigint,
  unixSeconds: number,
  platform: number,
): Bytes {
  const body = new Uint8Array(160)
  writeBeWord(body, 0, 32)
  body.set(encryptedMaterial, 4)
  writeBeWord(body, 36, 32)
  body.set(entropy.sessionRandom, 40)
  body.set(deviceTag, 72)
  body.set(entropy.firstNonce, 92)
  body.set(entropy.secondNonce, 112)
  const bits = BigInt.asUintN(64, dsid)
  for (let index = 0; index < 8; index += 1) {
    body[132 + index] = Number((bits >> BigInt((7 - index) * 8)) & 0xffn)
  }
  writeBeWord(body, 140, unixSeconds)
  writeBeWord(body, 144, platform)
  body.set(entropy.padding, 148)
  return body
}

function makeProvisioningStartBody(
  selectorInput: Bytes,
  hardwareHash: Bytes,
  entropy: ProvisioningBodyEntropy,
  dsid: bigint,
  unixSeconds: number,
  parameters: ProvisioningRequestParameters,
): Bytes {
  const encrypted = encryptProvisioningInput(selectorInput, parameters.selector)
  const tag = makeProvisioningHardwareTag(hardwareHash, parameters.hardware)
  return makeProvisioningBody(encrypted, tag, entropy, dsid, unixSeconds, 2)
}

function decodeProvisioningSpimMaterial(ciphertext: Bytes, parameters: { key: Bytes; iv: Bytes }): Bytes {
  const output = new Uint8Array(ciphertext.length)
  let previous: Bytes = parameters.iv.slice()
  for (let offset = 0; offset < output.length; offset += 16) {
    const block = ciphertext.slice(offset, offset + 16)
    const decrypted = aesDecryptBlock(parameters.key, block)
    for (let index = 0; index < 16; index += 1) output[offset + index] = decrypted[index] ^ previous[index]
    previous = block
  }
  return output
}

function decodeProvisioningResponseInputMatrices(encoded: Bytes, parameters: ResponseKeyParameters): number[][] {
  const result: number[][] = []
  for (let matrix = 0; matrix < 4; matrix += 1) {
    const codec = parameters.inputMatrixCodecs[matrix]
    const basis = codec.basisOffset.slice()
    for (const column of codec.columns) {
      if (column.sourceByte >= encoded.length) throw new Error("adi: SPIM matrix codec source byte out of range")
      const image = linearApply(column.columnMap, encoded[column.sourceByte])
      for (let bit = 0; bit < 8; bit += 1) {
        if (column.rowMask & (1 << bit)) basis[bit] ^= image
      }
    }
    result.push(basis)
  }
  return result
}

function invertProvisioningByteMap(basis: number[]): number[] {
  const rows = new Array<number>(8).fill(0)
  for (let row = 0; row < 8; row += 1) {
    rows[row] = 1 << (8 + row)
    for (let column = 0; column < 8; column += 1) {
      if (basis[column] & (1 << row)) rows[row] |= 1 << column
    }
  }
  for (let column = 0; column < 8; column += 1) {
    let pivot = column
    while (pivot < 8 && (rows[pivot] & (1 << column)) === 0) pivot += 1
    if (pivot === 8) throw new Error("adi: SPIM response input matrix is singular")
    const swap = rows[column]
    rows[column] = rows[pivot]
    rows[pivot] = swap
    for (let row = 0; row < 8; row += 1) {
      if (row !== column && (rows[row] & (1 << column)) !== 0) rows[row] ^= rows[column]
    }
  }
  const inverse = new Array<number>(8).fill(0)
  for (let column = 0; column < 8; column += 1) {
    for (let row = 0; row < 8; row += 1) {
      if (rows[row] & (1 << (8 + column))) inverse[column] |= 1 << row
    }
  }
  return inverse
}

function decodeProvisioningResponseRoundKeys(material: Bytes, parameters: ResponseKeyParameters): Bytes {
  const matrices = decodeProvisioningResponseInputMatrices(material.subarray(176, 240), parameters)
  const inverseMatrices = matrices.map(invertProvisioningByteMap)
  const schedule = new Uint8Array(176)
  for (let position = 0; position < 176; position += 1) {
    const row = position % 4
    const encoded = linearApply(parameters.encodedKeyMaps[row], material[position]) ^ parameters.roundKeyMasks[position]
    schedule[position] = linearApply(
      parameters.decodedKeyMaps[row],
      linearApply(inverseMatrices[row], byte(encoded)),
    )
  }
  const expanded = expandAes128Key(schedule.subarray(0, 16))
  for (let index = 0; index < 176; index += 1) {
    if (expanded[index] !== schedule[index]) throw new Error("adi: SPIM response round keys are not an AES schedule")
  }
  return schedule
}

function decodeProvisioningResponseKey(material: Bytes, parameters: ResponseKeyParameters): Bytes {
  return decodeProvisioningResponseRoundKeys(material, parameters).slice(0, 16)
}

function decryptProvisioningDigestParameter(ciphertext: Bytes, key: Bytes): Bytes {
  return aesDecryptBlock(key, ciphertext.slice(0, 16))
}

function transformProvisioningEndDigest(digest: Bytes, key: Bytes): Bytes {
  const encrypted = aesEncryptBlock(key, digest.subarray(0, 16))
  digest.set(encrypted, 0)
  return digest
}

function verifyProvisioningProfileChallenge(spim: Bytes, authenticationKey: Bytes): boolean {
  if (spim.length !== 347) return false
  if (
    readBeWord(spim, 0) !== 4 ||
    readBeWord(spim, 4) !== 240 ||
    readBeWord(spim, 264) !== 52 ||
    readBeWord(spim, 268) !== 4 ||
    readBeWord(spim, 320) !== 0xed9281d8
  ) {
    return false
  }
  const tag = transformProvisioningEndDigest(sha1(spim.subarray(4, 324)), authenticationKey)
  let difference = 0
  for (let index = 0; index < tag.length; index += 1) difference |= tag[index] ^ spim[324 + index]
  return difference === 0
}

interface ProvisioningChallengeFields {
  encryptedMaterial: Bytes
  encryptedDigestParameter: Bytes
  echoedServerField: Bytes
}

function readProvisioningChallengeFields(spim: Bytes): ProvisioningChallengeFields {
  if (spim.length < 324) throw new Error("adi: provisioning challenge is truncated")
  if (readBeWord(spim, 0) !== 4 || readBeWord(spim, 4) !== 240 || readBeWord(spim, 264) !== 52 || readBeWord(spim, 268) !== 4) {
    throw new Error("adi: unsupported provisioning challenge field layout")
  }
  return {
    encryptedMaterial: spim.subarray(8, 248),
    encryptedDigestParameter: spim.subarray(248, 264),
    echoedServerField: spim.subarray(264, 324),
  }
}

function hasProvisioningEndPacketFormat(packet: Bytes): boolean {
  if (packet.length !== 311 && packet.length !== 375 && packet.length !== 487 && packet.length !== 503) return false
  const version = readBeWord(packet, 0)
  const payloadSize = readBeWord(packet, 20)
  const marker = readBeWord(packet, packet.length - 31)
  return version === 4 && payloadSize === packet.length - 55 && marker === 0xed9281d8
}

function computeProvisioningEndPacketTag(packet: Bytes, key: Bytes): Bytes {
  if (packet.length !== 311 && packet.length !== 375 && packet.length !== 487 && packet.length !== 503) {
    throw new Error("adi: unsupported PTM packet length")
  }
  return transformProvisioningEndDigest(sha1(packet.subarray(4, packet.length - 27)), key)
}

function verifyProvisioningEndPacket(packet: Bytes, key: Bytes): boolean {
  if (!hasProvisioningEndPacketFormat(packet)) return false
  const expected = computeProvisioningEndPacketTag(packet, key)
  let difference = 0
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected[index] ^ packet[packet.length - 27 + index]
  }
  return difference === 0
}

function deriveProvisioningEndPayloadKey(
  spimCiphertext: Bytes,
  trustKey: Bytes,
  parameters: ProvisioningEndPacketParameters["payload"],
): Bytes {
  const material = decodeProvisioningSpimMaterial(spimCiphertext, parameters.spim)
  const responseKey = decodeProvisioningResponseKey(material, parameters.responseKey)
  const intermediate = aesEncryptBlock(responseKey, trustKey.slice(0, 16))
  return aesEncryptBlock(parameters.keyDerivationKey, intermediate)
}

function decryptAuthenticatedProvisioningEndPacket(
  spimCiphertext: Bytes,
  packet: Bytes,
  trustKey: Bytes,
  parameters: ProvisioningEndPacketParameters,
): Bytes {
  if (!verifyProvisioningEndPacket(packet, parameters.authenticationKey)) {
    throw new Error("adi: PTM packet framing or authentication is invalid")
  }
  const key = deriveProvisioningEndPayloadKey(spimCiphertext, trustKey, parameters.payload)
  const plaintext = new Uint8Array(packet.length - 55)
  let previous: Bytes = packet.slice(4, 20)
  for (let offset = 0; offset < plaintext.length; offset += 16) {
    const block = packet.slice(24 + offset, 40 + offset)
    const decoded = aesDecryptBlock(key, block)
    for (let index = 0; index < 16; index += 1) plaintext[offset + index] = decoded[index] ^ previous[index]
    previous = block
  }
  return plaintext
}

function readInteger(bytes: Bytes): bigint {
  let value = 0n
  for (const item of bytes) value = (value << 8n) | BigInt(item)
  return value
}

export class ProvisioningSession {
  private readonly spim: Bytes
  private readonly startBody: Bytes
  private readonly packet: Bytes

  constructor(spim: Bytes, hardwareHash: Bytes, unixSeconds: number) {
    if (!verifyProvisioningProfileChallenge(spim, end.authenticationKey)) {
      throw new Error("adi: SPIM challenge framing or authentication is invalid")
    }
    const entropy = randomProvisioningEntropy()
    const selected = takeSelectorEntropy(entropy.selector)
    const selector = makeProvisioningSelectorInput(selected, request.selectorSource, request.selector.inputMask)
    const bodyEntropy: ProvisioningBodyEntropy = {
      sessionRandom: entropy.body.subarray(0, 32),
      firstNonce: entropy.body.subarray(32, 52),
      secondNonce: entropy.body.subarray(52, 72),
      padding: entropy.body.subarray(72, 84),
    }
    const body = makeProvisioningStartBody(selector, hardwareHash, bodyEntropy, -1n, unixSeconds, request)
    const response = request.response
    const fields = readProvisioningChallengeFields(spim)
    const material = decodeProvisioningSpimMaterial(fields.encryptedMaterial, response.response.spim)
    const key = decodeProvisioningResponseKey(material, response.response.key)
    let previous: Bytes = entropy.nonce.slice()
    const cipher = new Uint8Array(144)
    for (let offset = 0; offset < 144; offset += 16) {
      for (let index = 0; index < 16; index += 1) previous[index] ^= body[offset + index]
      previous = aesEncryptBlock(key, previous)
      cipher.set(previous, offset)
    }
    const parameter = decryptProvisioningDigestParameter(fields.encryptedDigestParameter, response.digestKey)
    const signedData = new Uint8Array(184)
    signedData.set(cipher, 0)
    signedData.set(parameter, 144)
    signedData.set(response.response.hashSuffix, 160)
    const tag = sha256(signedData)
    const packet = new Uint8Array(260)
    packet[3] = 4
    packet.set(entropy.nonce, 4)
    packet[23] = 144
    packet.set(cipher, 24)
    packet.set(tag, 168)
    packet.set(fields.echoedServerField, 200)
    this.spim = spim.slice()
    this.startBody = body
    this.packet = packet
  }

  get request(): Bytes {
    return this.packet
  }

  finish(ptm: Bytes, trustKey: Bytes): StateBody {
    if (!verifyProvisioningProfileChallenge(this.spim, end.authenticationKey)) {
      throw new Error("adi: SPIM challenge framing or authentication is invalid")
    }
    const payload = decryptAuthenticatedProvisioningEndPacket(this.spim.subarray(8, 248), ptm, trustKey, end)
    if (readInteger(this.startBody.subarray(132, 140)) === STORE_PROFILE) {
      if (payload.length !== 320 || readBeWord(payload, 0) !== 272 || readBeWord(payload, 276) !== 32) {
        throw new Error("adi: unsupported Store provisioning fields")
      }
      let difference = 0
      for (let index = 0; index < 32; index += 1) difference |= this.startBody[40 + index] ^ payload[280 + index]
      if (difference !== 0) throw new Error("adi: store response belongs to a different start session")
      return {
        profile: STORE_PROFILE,
        profileData: this.startBody.slice(72, 132),
        secondary: payload.slice(4, 276),
        encryptedSeed: this.startBody.slice(4, 36),
        option: null,
        extraData: new Uint8Array(8),
      }
    }
    throw new Error("adi: unsupported provisioning profile kind")
  }
}
