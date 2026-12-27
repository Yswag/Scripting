import type { Bytes } from "../../util"
import { randomBytes, sha1, sha256 } from "../../util"
import { aesDecryptBlock, aesEncryptBlock, expandAes128Key } from "./aes"
import { adjustHardwareMixer, adjustHardwareSeed } from "./adjust"
import { byte, linearApply, rotl8 } from "./mix"
import {
  type ProvisioningCipherParameters,
  type ProvisioningEndParameters,
  type ProvisioningEndPacketParameters,
  type ProvisioningRequestParameters,
  type ProvisioningResponseParameters,
  type ProvisioningSelectorSourceParameters,
  type ProvisioningStartParameters,
  end,
  request,
  selectorSource,
} from "./parameters"
import { GRANDSLAM_PROFILE, type StateBody } from "./state"

export interface ProvisioningBodyEntropy {
  sessionRandom: Bytes
  firstNonce: Bytes
  secondNonce: Bytes
  padding: Bytes
}

export interface ProvisioningSessionEntropy {
  selector: Bytes
  body: Bytes
  nonce: Bytes
}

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

function makeProvisioningSelectorInput(random: Bytes, source: ProvisioningSelectorSourceParameters, mask: Bytes): Bytes {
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

function assembleProvisioningCpim(nonce: Bytes, response: Bytes, echoedServerField: Bytes): Bytes {
  const packet = new Uint8Array(276)
  packet[3] = 5
  packet.set(nonce, 4)
  packet[23] = 160
  packet.set(response, 24)
  packet.set(echoedServerField, 216)
  return packet
}

function decryptProvisioningDigestParameter(ciphertext: Bytes, key: Bytes): Bytes {
  return aesDecryptBlock(key, ciphertext.subarray(0, 16))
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

function decodeProvisioningResponseInputMatrices(encoded: Bytes, parameters: ProvisioningResponseParameters["key"]): Bytes[] {
  const result: Bytes[] = []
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

function invertProvisioningByteMap(basis: Bytes): Bytes {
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
  const inverse = new Uint8Array(8)
  for (let column = 0; column < 8; column += 1) {
    for (let row = 0; row < 8; row += 1) {
      if (rows[row] & (1 << (8 + column))) inverse[column] |= 1 << row
    }
  }
  return inverse
}

function decodeProvisioningResponseRoundKeys(material: Bytes, parameters: ProvisioningResponseParameters["key"]): Bytes {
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

function decodeProvisioningResponseKey(material: Bytes, parameters: ProvisioningResponseParameters["key"]): Bytes {
  return decodeProvisioningResponseRoundKeys(material, parameters).subarray(0, 16)
}

function makeProvisioningPayload(ciphertext: Bytes, parameter: Bytes, suffix: Bytes): Bytes {
  const digest = sha256(concatParts(ciphertext, parameter, suffix))
  const result = new Uint8Array(192)
  result.set(ciphertext, 0)
  result.set(digest, 160)
  return result
}

function concatParts(...parts: Bytes[]): Bytes {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

function encryptProvisioningResponseBody(plaintext: Bytes, key: Bytes, nonce: Bytes): Bytes {
  const ciphertext = new Uint8Array(160)
  let previous: Bytes = nonce.slice()
  for (let offset = 0; offset < 160; offset += 16) {
    const block = new Uint8Array(16)
    for (let index = 0; index < 16; index += 1) block[index] = plaintext[offset + index] ^ previous[index]
    previous = aesEncryptBlock(key, block)
    ciphertext.set(previous, offset)
  }
  return ciphertext
}

function encryptProvisioningResponse(plaintext: Bytes, key: Bytes, nonce: Bytes, parameter: Bytes, suffix: Bytes): Bytes {
  return makeProvisioningPayload(encryptProvisioningResponseBody(plaintext, key, nonce), parameter, suffix)
}

function makeProvisioningResponseFromSpim(
  spimCiphertext: Bytes,
  plaintext: Bytes,
  nonce: Bytes,
  parameter: Bytes,
  parameters: ProvisioningResponseParameters,
): Bytes {
  const material = decodeProvisioningSpimMaterial(spimCiphertext, parameters.spim)
  const key = decodeProvisioningResponseKey(material, parameters.key)
  return encryptProvisioningResponse(plaintext, key, nonce, parameter, parameters.hashSuffix)
}

function takeProvisioningSelectorEntropy(random: Bytes): Bytes {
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

export interface ProvisioningChallengeFields {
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

function makeProvisioningCpim(spim: Bytes, body: Bytes, nonce: Bytes, parameters: ProvisioningStartParameters): Bytes {
  const fields = readProvisioningChallengeFields(spim)
  const digestParameter = decryptProvisioningDigestParameter(fields.encryptedDigestParameter, parameters.digestKey)
  const response = makeProvisioningResponseFromSpim(
    fields.encryptedMaterial,
    body,
    nonce,
    digestParameter,
    parameters.response,
  )
  return assembleProvisioningCpim(nonce, response, fields.echoedServerField)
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

export interface ProvisioningProfileStart {
  body: Bytes
  packet: Bytes
}

function beginProvisioningProfile(
  spim: Bytes,
  selectorRandom: Bytes,
  hardwareHash: Bytes,
  entropy: ProvisioningBodyEntropy,
  unixSeconds: number,
  nonce: Bytes,
  sourceParameters: ProvisioningSelectorSourceParameters,
  requestParameters: ProvisioningRequestParameters,
  authenticationKey: Bytes,
  platform: number,
): ProvisioningProfileStart {
  if (platform !== 1 && platform !== 2 && platform !== 3 && platform !== 4) {
    throw new Error("adi: unsupported ADI provisioning platform")
  }
  if (!verifyProvisioningProfileChallenge(spim, authenticationKey)) {
    throw new Error("adi: SPIM challenge framing or authentication is invalid")
  }
  const random = takeProvisioningSelectorEntropy(selectorRandom)
  const selectorInput = makeProvisioningSelectorInput(random, sourceParameters, requestParameters.selector.inputMask)
  const encrypted = encryptProvisioningInput(selectorInput, requestParameters.selector)
  const tag = makeProvisioningHardwareTag(hardwareHash, requestParameters.hardware)
  const body = makeProvisioningBody(encrypted, tag, entropy, -2n, unixSeconds, platform)
  const packet = makeProvisioningCpim(spim, body, nonce, requestParameters.response)
  return { body, packet }
}

function readStateBodyInteger(bytes: Bytes): bigint {
  let value = 0n
  for (const item of bytes) value = (value << 8n) | BigInt(item)
  return value
}

function makeProvisionedProfile(startBody: Bytes, payload: Bytes): StateBody {
  const platform = readBeWord(startBody, 144)
  const secondarySize = platform === 1 ? 400 : platform === 4 ? 384 : 208
  if (
    (platform !== 1 && platform !== 2 && platform !== 3 && platform !== 4) ||
    payload.length !== secondarySize + 48 ||
    readBeWord(startBody, 0) !== 32 ||
    readBeWord(startBody, 36) !== 32 ||
    readStateBodyInteger(startBody.subarray(132, 140)) !== GRANDSLAM_PROFILE ||
    readBeWord(payload, 0) !== secondarySize ||
    readBeWord(payload, secondarySize + 4) !== 32
  ) {
    throw new Error("adi: unsupported fresh GrandSlam profile fields")
  }
  let nonceDifference = 0
  for (let index = 0; index < 32; index += 1) {
    nonceDifference |= startBody[40 + index] ^ payload[secondarySize + 8 + index]
  }
  if (nonceDifference !== 0) throw new Error("adi: provisioning response belongs to a different start session")
  return {
    profile: GRANDSLAM_PROFILE,
    profileData: startBody.slice(72, 132),
    secondary: payload.slice(4, 4 + secondarySize),
    encryptedSeed: startBody.slice(4, 36),
    option: platform === 3 ? platform : null,
    extraData: new Uint8Array(8),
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

function deriveProvisioningEndPayloadKey(spimCiphertext: Bytes, trustKey: Bytes, parameters: ProvisioningEndParameters): Bytes {
  const material = decodeProvisioningSpimMaterial(spimCiphertext, parameters.spim)
  const responseKey = decodeProvisioningResponseKey(material, parameters.responseKey)
  const intermediate = aesEncryptBlock(responseKey, trustKey.subarray(0, 16))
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

function finishProvisioningProfile(
  spim: Bytes,
  startBody: Bytes,
  ptm: Bytes,
  trustKey: Bytes,
  parameters: ProvisioningEndPacketParameters,
): StateBody {
  if (!verifyProvisioningProfileChallenge(spim, parameters.authenticationKey)) {
    throw new Error("adi: SPIM challenge framing or authentication is invalid")
  }
  const payload = decryptAuthenticatedProvisioningEndPacket(spim.subarray(8, 248), ptm, trustKey, parameters)
  return makeProvisionedProfile(startBody, payload)
}

export function randomProvisioningEntropy(): ProvisioningSessionEntropy {
  return { selector: randomNonzero(32), body: randomNonzero(84), nonce: randomNonzero(16) }
}

export class ProvisioningSession {
  private readonly spim: Bytes
  private readonly startBody: Bytes
  private readonly packet: Bytes

  constructor(spim: Bytes, hardwareHash: Bytes, unixSeconds: number, platform = 2) {
    const entropy = randomProvisioningEntropy()
    const bodyEntropy: ProvisioningBodyEntropy = {
      sessionRandom: entropy.body.subarray(0, 32),
      firstNonce: entropy.body.subarray(32, 52),
      secondNonce: entropy.body.subarray(52, 72),
      padding: entropy.body.subarray(72, 84),
    }
    const start = beginProvisioningProfile(
      spim,
      entropy.selector,
      hardwareHash,
      bodyEntropy,
      unixSeconds,
      entropy.nonce,
      selectorSource,
      request,
      end.authenticationKey,
      platform,
    )
    this.spim = spim.slice()
    this.startBody = start.body
    this.packet = start.packet
  }

  get request(): Bytes {
    return this.packet
  }

  finish(ptm: Bytes, trustKey: Bytes): StateBody {
    return finishProvisioningProfile(this.spim, this.startBody, ptm, trustKey, end)
  }
}
