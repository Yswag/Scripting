import type { Bytes } from "../../util"
import { fromHex, sha1 } from "../../util"
import { aesDecryptBlock, aesEncryptBlock } from "./aes"
import { byte, rotl8 } from "./mix"
import { mutateFileKeyState } from "./mutation"
import {
  state,
  type SeedCipherParameters,
  type StateBodyKeyParameters,
  type StateBodySchemaParameters,
} from "./parameters"
import {
  fileKeyInitialTables,
  fileKeyInputToHashMask,
  fileKeyPreparationBase,
  fileKeyReductionToHashMask,
  stateBodyOutputMask,
  stateFileTagKeyBaseMessage,
} from "./tables"

const preparationBase = fromHex(fileKeyPreparationBase)
const initialTables = fromHex(fileKeyInitialTables)
const tagBaseMessage = fromHex(stateFileTagKeyBaseMessage)
const outputMask = fromHex(stateBodyOutputMask)
const inputMask = fromHex(fileKeyInputToHashMask)
const reductionMask = fromHex(fileKeyReductionToHashMask)

const DIFFUSION_SIZE = 319
const DIFFUSION_STEPS = 1276

export const GRANDSLAM_PROFILE = 0xfffffffffffffffen

function md5(bytes: Bytes): Bytes {
  const D: any = (globalThis as any).Data
  const Crypto: any = (globalThis as any).Crypto
  return new Uint8Array(Crypto.md5(D.fromUint8Array(bytes)).toUint8Array())
}

function mod(value: number, size: number): number {
  return ((value % size) + size) % size
}

function readWord(bytes: Bytes, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

function appendWord(target: number[], value: number): void {
  target.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff)
}

interface StateFileView {
  version: number
  prefix: Bytes
  iv: Bytes
  ciphertext: Bytes
  authenticationTag: Bytes
}

function parseStateFile(file: Bytes): StateFileView {
  const headerSize = 8
  const ivSize = 16
  const tagSize = 20
  if (file.length < headerSize + ivSize + 16 + tagSize) throw new Error("adi: truncated state file")
  const version = readWord(file, 0)
  if (version !== 1 && version !== 3) throw new Error("adi: unsupported state file version")
  const prefixSize = readWord(file, 4)
  if (prefixSize > file.length - (headerSize + ivSize + 16 + tagSize)) throw new Error("adi: state prefix exceeds file")
  const ivOffset = headerSize + prefixSize
  const ciphertextOffset = ivOffset + ivSize
  const tagOffset = file.length - tagSize
  const ciphertextSize = tagOffset - ciphertextOffset
  if (ciphertextSize % ivSize !== 0) throw new Error("adi: state ciphertext is not block aligned")
  return {
    version,
    prefix: file.subarray(headerSize, headerSize + prefixSize),
    iv: file.subarray(ivOffset, ivOffset + ivSize),
    ciphertext: file.subarray(ciphertextOffset, tagOffset),
    authenticationTag: file.subarray(tagOffset, tagOffset + tagSize),
  }
}

export interface StateBody {
  profile: bigint
  profileData: Bytes
  secondary: Bytes
  encryptedSeed: Bytes
  option: number | null
  extraData: Bytes
}

function readInteger(bytes: Bytes): bigint {
  let value = 0n
  for (const item of bytes) value = (value << 8n) | BigInt(item)
  return value
}

function supportedProfile(profile: bigint, secondarySize: number): boolean {
  if (secondarySize === 272) return profile === GRANDSLAM_PROFILE + 1n
  return profile === GRANDSLAM_PROFILE && (secondarySize === 208 || secondarySize === 384 || secondarySize === 400)
}

export function serializeStateBody(body: StateBody, schema: StateBodySchemaParameters, padding: Bytes): Bytes {
  const secondarySize = body.secondary.length
  if (!supportedProfile(body.profile, secondarySize)) throw new Error("adi: unsupported state profile")
  const areaSize = 8 + 60 + secondarySize + 32 + 8 + 5 * 8 + (body.option !== null ? 12 : 0)
  const unpadded = 12 + areaSize
  if (padding.length !== (16 - (unpadded % 16)) % 16) throw new Error("adi: incorrect body padding")
  const bytes: number[] = []
  const appendInteger = (value: bigint, size: number): void => {
    for (let index = 0; index < size; index += 1) {
      bytes.push(Number((value >> BigInt(8 * (size - index - 1))) & 0xffn))
    }
  }
  const appendRecord = (index: number, value: Bytes): void => {
    appendInteger(BigInt(schema.recordTags[index]), 4)
    appendInteger(BigInt(value.length), 4)
    for (const item of value) bytes.push(item)
  }
  appendInteger(1n, 4)
  appendInteger(BigInt(schema.outerTag), 4)
  appendInteger(BigInt(areaSize), 4)
  appendInteger(BigInt(schema.recordTags[0]), 4)
  appendInteger(8n, 4)
  appendInteger(body.profile, 8)
  appendRecord(1, body.profileData)
  appendRecord(2, body.secondary)
  appendRecord(3, body.encryptedSeed)
  if (body.option !== null) {
    appendInteger(BigInt(schema.recordTags[4]), 4)
    appendInteger(4n, 4)
    appendInteger(BigInt(body.option), 4)
  }
  appendRecord(5, body.extraData)
  for (const item of padding) bytes.push(item)
  const out = new Uint8Array(bytes.length)
  for (let index = 0; index < out.length; index += 1) {
    out[index] = bytes[index] ^ schema.fieldMask[index % 16]
  }
  return out
}

export function parseStateBody(encoded: Bytes, schema: StateBodySchemaParameters): StateBody {
  if (encoded.length < 16 || encoded.length % 16 !== 0) throw new Error("adi: invalid state body alignment")
  const bytes = new Uint8Array(encoded.length)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = encoded[index] ^ schema.fieldMask[index % 16]
  }
  const number = (offset: number): number => readWord(bytes, offset)
  if (number(0) !== 1 || number(4) !== schema.outerTag) throw new Error("adi: unsupported state body header")
  const areaSize = number(8)
  if (areaSize > bytes.length - 12 || bytes.length - 12 - areaSize > 15) throw new Error("adi: invalid state record area")
  const end = 12 + areaSize
  let cursor = 12
  const fields: Array<Bytes | null> = [null, null, null, null, null, null]
  for (let index = 0; index < 6; index += 1) {
    if (index === 4 && end - cursor >= 8 && number(cursor) === schema.recordTags[5]) continue
    if (end - cursor < 8 || number(cursor) !== schema.recordTags[index]) throw new Error("adi: missing state record")
    const size = number(cursor + 4)
    if (index === 4 && size !== 4) throw new Error("adi: invalid option record length")
    cursor += 8
    if (size > end - cursor) throw new Error("adi: state record exceeds container")
    fields[index] = bytes.subarray(cursor, cursor + size)
    cursor += size
  }
  if (cursor !== end) throw new Error("adi: state record area mismatch")
  const profileField = fields[0]
  const dataField = fields[1]
  const secondaryField = fields[2]
  const seedField = fields[3]
  const optionField = fields[4]
  const extraField = fields[5]
  if (profileField === null || dataField === null || secondaryField === null || seedField === null || extraField === null) {
    throw new Error("adi: missing state record")
  }
  if (profileField.length !== 8 || dataField.length !== 60 || seedField.length !== 32 || extraField.length !== 8) {
    throw new Error("adi: invalid state record lengths")
  }
  const profile = readInteger(profileField)
  if (!supportedProfile(profile, secondaryField.length)) throw new Error("adi: unsupported state profile")
  return {
    profile,
    profileData: dataField.slice(),
    secondary: secondaryField.slice(),
    encryptedSeed: seedField.slice(),
    option: optionField === null ? null : Number(readInteger(optionField)),
    extraData: extraField.slice(),
  }
}

function computeStateFileTag(file: Bytes, key: Bytes): Bytes {
  parseStateFile(file)
  const digest = sha1(file.subarray(4, file.length - 20))
  const encrypted = aesEncryptBlock(key, digest.subarray(0, 16))
  digest.set(encrypted, 0)
  return digest
}

function verifyStateFileTag(file: Bytes, key: Bytes): boolean {
  const envelope = parseStateFile(file)
  const expected = computeStateFileTag(file, key)
  let difference = 0
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected[index] ^ envelope.authenticationTag[index]
  }
  return difference === 0
}

function decodeStateFileBody(ciphertext: Bytes, key: Bytes, iv: Bytes): Bytes {
  const out = new Uint8Array(ciphertext.length)
  let previous: Bytes = iv.slice()
  for (let offset = 0; offset < ciphertext.length; offset += 16) {
    const block = ciphertext.slice(offset, offset + 16)
    const plain = aesDecryptBlock(key, block)
    for (let index = 0; index < 16; index += 1) {
      out[offset + index] = plain[index] ^ previous[index] ^ outputMask[index]
    }
    previous = block
  }
  return out
}

function encodeStateFileBody(body: Bytes, key: Bytes, iv: Bytes): Bytes {
  if (body.length === 0 || body.length % 16 !== 0) throw new Error("adi: state body must contain complete blocks")
  const out = new Uint8Array(body.length)
  let previous: Bytes = iv.slice()
  for (let offset = 0; offset < body.length; offset += 16) {
    const block = new Uint8Array(16)
    for (let index = 0; index < 16; index += 1) {
      block[index] = body[offset + index] ^ outputMask[index] ^ previous[index]
    }
    previous = aesEncryptBlock(key, block)
    out.set(previous, offset)
  }
  return out
}

function prepareFileKeyBuffer(hardwareDigest: Bytes, prefix: Bytes): Bytes {
  if (prefix.length > 227) throw new Error("adi: state prefix exceeds prepared buffer")
  const prepared = preparationBase.slice()
  for (let index = 0; index < hardwareDigest.length; index += 1) prepared[index] ^= hardwareDigest[index]
  for (let index = 0; index < prefix.length; index += 1) prepared[20 + index] ^= prefix[index]
  return prepared
}

function prepareFileKeyInput(hardwareDigest: Bytes, prefix: Bytes): Bytes {
  return prepareFileKeyBuffer(hardwareDigest, prefix).subarray(0, 28 + prefix.length)
}

function assembleFileKeyMd5Message(hardwareDigest: Bytes, prefix: Bytes, reduced: Bytes): Bytes {
  const message = prepareFileKeyBuffer(hardwareDigest, prefix)
  for (let index = 0; index < message.length; index += 1) message[index] ^= inputMask[index % 16]
  for (let index = 0; index < 16; index += 1) message[index] = reduced[index] ^ reductionMask[index]
  return message
}

function mixFileKeyState(stateBytes: Bytes, steps: number): Bytes {
  for (let step = 0; step < steps; step += 1) {
    const first = stateBytes[step % DIFFUSION_SIZE] ^ rotl8(stateBytes[mod(step - 13, DIFFUSION_SIZE)], 3)
    const second = rotl8(stateBytes[mod(step - 57, DIFFUSION_SIZE)], 5)
    const third = rotl8(stateBytes[mod(step - 155, DIFFUSION_SIZE)], 7)
    stateBytes[step % DIFFUSION_SIZE] = byte(first + second - third)
  }
  return stateBytes
}

function diffuseFileKeyInput(input: Bytes): Bytes {
  const diffusion = new Uint8Array(DIFFUSION_SIZE)
  for (let index = 0; index < diffusion.length; index += 1) diffusion[index] = input[index % input.length]
  return mixFileKeyState(diffusion, DIFFUSION_STEPS)
}

function foldFileKeyBytes(input: Bytes, values: Bytes): void {
  for (let index = 0; index < values.length; index += 1) input[index % input.length] ^= values[index]
}

function mixFileKeyInput(input: Bytes, steps: number): void {
  const size = input.length
  for (let step = 0; step < steps; step += 1) {
    const first = rotl8(input[mod(step - 7, size)], 1)
    const second = rotl8(input[mod(step - 37, size)], 6)
    const third = rotl8(input[mod(step - 177, size)], 5)
    input[step % size] ^= byte(first ^ second ^ third)
  }
}

function deriveStateFileTagKey(firstStageDigest: Bytes): Bytes {
  const message = tagBaseMessage.slice()
  for (let index = 0; index < firstStageDigest.length; index += 1) message[16 + index] ^= firstStageDigest[index]
  return md5(message)
}

function deriveFileKeyDigest(hardwareDigest: Bytes, prefix: Bytes): Bytes {
  const prepared = prepareFileKeyInput(hardwareDigest, prefix)
  const nonlinear = mutateFileKeyState(diffuseFileKeyInput(prepared), initialTables)
  const input = nonlinear.input
  foldFileKeyBytes(input, nonlinear.tables.subarray(0, 64))
  foldFileKeyBytes(input, nonlinear.tables.subarray(64, 128))
  foldFileKeyBytes(input, nonlinear.state)
  mixFileKeyInput(input, 256)
  return md5(assembleFileKeyMd5Message(hardwareDigest, prefix, input))
}

function deriveStateFileBodyKey(firstStageDigest: Bytes, parameters: StateBodyKeyParameters): Bytes {
  const input = new Uint8Array(16)
  for (let index = 0; index < 16; index += 1) input[index] = firstStageDigest[index] ^ parameters.inputWhitening[index]
  const key = aesEncryptBlock(parameters.programKey, input)
  for (let index = 0; index < 16; index += 1) key[index] ^= parameters.outputWhitening[index]
  return key
}

export function encodeBoundStateFile(
  version: number,
  body: Bytes,
  hardwareDigest: Bytes,
  prefix: Bytes,
  iv: Bytes,
): Bytes {
  const digest = deriveFileKeyDigest(hardwareDigest, prefix)
  const bodyKey = deriveStateFileBodyKey(digest, state.bodyKey)
  const ciphertext = encodeStateFileBody(body, bodyKey, iv)
  const file = new Uint8Array(24 + prefix.length + ciphertext.length + 20)
  const header: number[] = []
  appendWord(header, version)
  appendWord(header, prefix.length)
  file.set(header, 0)
  file.set(prefix, 8)
  file.set(iv, 8 + prefix.length)
  file.set(ciphertext, 24 + prefix.length)
  const authenticationKey = deriveStateFileTagKey(digest)
  const tag = computeStateFileTag(file, authenticationKey)
  file.set(tag, file.length - 20)
  return file
}

export function decodeBoundStateFile(file: Bytes, hardwareDigest: Bytes): Bytes {
  const envelope = parseStateFile(file)
  const digest = deriveFileKeyDigest(hardwareDigest, envelope.prefix)
  const authenticationKey = deriveStateFileTagKey(digest)
  if (!verifyStateFileTag(file, authenticationKey)) throw new Error("adi: state file authentication failed")
  const bodyKey = deriveStateFileBodyKey(digest, state.bodyKey)
  return decodeStateFileBody(envelope.ciphertext, bodyKey, envelope.iv)
}

export function decodeStateSeed(ciphertext: Bytes, parameters: SeedCipherParameters): Bytes {
  const seed = new Uint8Array(32)
  let previous: Bytes = parameters.iv.slice()
  for (let offset = 0; offset < seed.length; offset += 16) {
    const block = ciphertext.slice(offset, offset + 16)
    const plain = aesDecryptBlock(parameters.key, block)
    for (let index = 0; index < 16; index += 1) seed[offset + index] = plain[index] ^ previous[index]
    previous = block
  }
  return seed
}
