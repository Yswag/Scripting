import {
  aesInverseSbox, aesSbox, decoderConstants, initialKeyStreamState, keyMaterialMask,
  keyStreamCoefficients, macDivisors, macOffsets, macPairs, macRcon, macRows, macSources,
  macWidths, pairSumsOutputs, pairSumsPermutation, pairSumsSources, payloadPadding,
  profileCertificatePattern,
} from "./sap-tables"
import { aes128EcbDecrypt, aes128EcbEncrypt, modPow, sha1 } from "../crypto"
import { be32, bytesToBigInt, concatBytes, fromHex, randomBytes, type Bytes } from "../encoding"

const DEVICE_TYPE = 66

const decoderConstantsBytes = fromHex(decoderConstants)
const payloadPaddingBytes = fromHex(payloadPadding)
const keyMaterialMaskBytes = fromHex(keyMaterialMask)
const aesSboxBytes = fromHex(aesSbox)
const aesInverseSboxBytes = fromHex(aesInverseSbox)
const macRconBytes = fromHex(macRcon)
const macWidthsBytes = fromHex(macWidths)
const profilePatternBytes = fromHex(profileCertificatePattern)

const inputMaskBytes = decoderConstantsBytes.subarray(0, 16)
const outputMaskBytes = decoderConstantsBytes.subarray(16, 32)
const positionMaskBytes = decoderConstantsBytes.subarray(32, 48)
const macPairMasksBytes = decoderConstantsBytes.subarray(596)

function listToBytes(values: number[]): Bytes {
  const out = new Uint8Array(values.length)
  for (let index = 0; index < values.length; index += 1) out[index] = values[index]
  return out
}

const initialKeyStream = listToBytes(initialKeyStreamState)

function mgf1Sha1(seed: Bytes, length: number): Bytes {
  const output = new Uint8Array(length)
  let filled = 0
  for (let counter = 0; filled < length; counter += 1) {
    const digest = sha1(concatBytes(seed, be32(counter)))
    const count = Math.min(digest.length, length - filled)
    output.set(digest.subarray(0, count), filled)
    filled += count
  }
  return output
}

function encodeInitialOaep(message: Bytes, seed: Bytes): Bytes {
  const encoded = new Uint8Array(256)
  const database = encoded.subarray(21)
  database.set(sha1(new Uint8Array(0)), 0)
  database[database.length - message.length - 1] = 1
  database.set(message, database.length - message.length)
  const databaseMask = mgf1Sha1(seed, database.length)
  for (let index = 0; index < database.length; index += 1) database[index] ^= databaseMask[index]
  const seedMask = mgf1Sha1(database, seed.length)
  for (let index = 0; index < seed.length; index += 1) encoded[1 + index] = seed[index] ^ seedMask[index]
  return encoded
}

function rsaPublic(encoded: Bytes, modulus: Bytes): Bytes {
  const value = modPow(bytesToBigInt(encoded), 65537n, bytesToBigInt(modulus))
  const out = new Uint8Array(256)
  let current = value
  for (let index = 255; index >= 0; index -= 1) {
    out[index] = Number(current & 255n)
    current >>= 8n
  }
  return out
}

function hmacSha1(key: Bytes, message: Bytes): Bytes {
  const block = new Uint8Array(64)
  block.set(key.length > 64 ? sha1(key) : key)
  const inner = new Uint8Array(64 + message.length)
  const outer = new Uint8Array(64 + 20)
  for (let index = 0; index < 64; index += 1) {
    inner[index] = block[index] ^ 0x36
    outer[index] = block[index] ^ 0x5c
  }
  inner.set(message, 64)
  outer.set(sha1(inner), 64)
  return sha1(outer)
}

function encryptInitialPayload(loaderKey: Bytes, payloadNonce: Bytes, padding: Bytes, transportKey: Bytes, iv: Bytes, deviceType: number): Bytes {
  const plaintext = new Uint8Array(48)
  plaintext[0] = 2
  plaintext.set(be32(deviceType), 1)
  plaintext.set(loaderKey, 5)
  plaintext.set(payloadNonce, 21)
  plaintext.set(padding, 37)
  const ciphertext = new Uint8Array(48)
  let previous: Bytes = iv.slice()
  for (let offset = 0; offset < 48; offset += 16) {
    const block = new Uint8Array(16)
    for (let index = 0; index < 16; index += 1) block[index] = plaintext[offset + index] ^ previous[index]
    previous = aes128EcbEncrypt(transportKey, block)
    ciphertext.set(previous, offset)
  }
  return ciphertext
}

function assembleInitialRequest(identifier: Bytes, rsaBlock: Bytes, iv: Bytes, encrypted: Bytes, authenticationKey: Bytes): Bytes {
  const packet = new Uint8Array(354)
  packet[0] = 1
  packet[1] = 8
  packet.set(identifier, 2)
  packet.set(rsaBlock, 10)
  packet.set(iv, 266)
  packet[285] = 48
  packet.set(encrypted, 286)
  packet.set(hmacSha1(authenticationKey, encrypted), 334)
  return packet
}

interface DerNode {
  tag: number
  value: Bytes
}

function derRead(bytes: Bytes, offset: number): { node: DerNode; next: number } {
  const tag = bytes[offset]
  let length = bytes[offset + 1]
  let cursor = offset + 2
  if ((length & 0x80) !== 0) {
    const count = length & 0x7f
    length = 0
    for (let index = 0; index < count; index += 1) length = (length << 8) | bytes[cursor + index]
    cursor += count
  }
  return { node: { tag, value: bytes.slice(cursor, cursor + length) }, next: cursor + length }
}

function derChildren(value: Bytes): DerNode[] {
  const nodes: DerNode[] = []
  let offset = 0
  while (offset < value.length) {
    const read = derRead(value, offset)
    nodes.push(read.node)
    offset = read.next
  }
  return nodes
}

interface CertificateParameters {
  identifier: Bytes
  modulus: Bytes
}

function certificateParameters(container: Bytes): CertificateParameters {
  if (container.length < 6 || container[0] !== 1 || container[1] === 0 || container[1] > 8) {
    throw new Error("sap: unsupported certificate container")
  }
  let offset = 2
  let leaf: Bytes = new Uint8Array(0)
  for (let index = 0; index < container[1]; index += 1) {
    if (container.length - offset < 4) throw new Error("sap: truncated certificate length")
    let length = 0
    for (let byte = 0; byte < 4; byte += 1) length = (length << 8) | container[offset + byte]
    offset += 4
    if (length === 0 || length > container.length - offset) throw new Error("sap: truncated certificate")
    leaf = container.slice(offset, offset + length)
    offset += length
  }
  const certificate = derRead(leaf, 0).node
  if (certificate.tag !== 0x30) throw new Error("sap: certificate is not a sequence")
  const certificateChildren = derChildren(certificate.value)
  if (certificateChildren.length === 0) throw new Error("sap: empty certificate")
  const tbs = derChildren(certificateChildren[0].value)
  let identifier: Bytes | null = null
  let modulus: Bytes | null = null
  for (const child of tbs) {
    if (child.tag === 0x02 && child.value.length === 8 && identifier === null) identifier = child.value
    if (child.tag === 0x30 && modulus === null) {
      const inner = derChildren(child.value)
      if (inner.length >= 2 && inner[0].tag === 0x30 && inner[1].tag === 0x03) {
        const bits = inner[1].value
        if (bits[0] !== 0) throw new Error("sap: unsupported key bit string")
        const rsa = derChildren(derRead(bits, 1).node.value)
        if (rsa.length < 2 || rsa[0].tag !== 0x02 || rsa[1].tag !== 0x02) throw new Error("sap: unsupported RSA key")
        let modulusBytes = rsa[0].value
        if (modulusBytes.length === 257 && modulusBytes[0] === 0) modulusBytes = modulusBytes.slice(1)
        if (modulusBytes.length !== 256) throw new Error("sap: unsupported RSA modulus")
        if (bytesToBigInt(rsa[1].value) !== 65537n) throw new Error("sap: unsupported RSA exponent")
        modulus = modulusBytes
      }
    }
  }
  if (identifier === null || modulus === null) throw new Error("sap: certificate lacks serial or RSA key")
  return { identifier, modulus }
}

function decryptBlock(key: Bytes, ciphertext: Bytes): Bytes {
  return aes128EcbDecrypt(key, ciphertext)
}

function keyStreamByte(state: Bytes, input: number): { output: number; next: Bytes } {
  const a = state[0] >>> 0
  const b = state[1] >>> 0
  const c = state[2] >>> 0
  const d = state[3] >>> 0
  const mixed = (a + input * keyStreamCoefficients[0] + keyStreamCoefficients[1]) >>> 0
  const reduced = (mixed ^ (mixed % 257)) >>> 0
  const combined = (reduced + b - c) >>> 0
  const feedback = ((combined ^ d) + keyStreamCoefficients[2]) >>> 0
  const first = (((b + feedback + c - (d ^ feedback)) >>> 0) ^ keyStreamCoefficients[3]) >>> 0
  return {
    output: (input ^ a) & 0xff,
    next: new Uint8Array([
      first,
      (((b + feedback) >>> 0) ^ first) >>> 0,
      (((c ^ feedback) >>> 0) - first) >>> 0,
      (((d ^ feedback) >>> 0) - first) >>> 0,
    ]),
  }
}

function unmaskKeyMaterial(input: Bytes): Bytes {
  const output = input.slice()
  for (let index = 0; index < output.length; index += 1) output[index] ^= keyMaterialMaskBytes[index % keyMaterialMaskBytes.length]
  return output
}

function decodeKeyMaterialBlocks(input: Bytes, key: Bytes, iv: Bytes, inputMask: Bytes, outputMask: Bytes): Bytes {
  let state: Bytes = initialKeyStream.slice()
  let previous: Bytes = iv.slice()
  const output = new Uint8Array(input.length)
  for (let offset = 0; offset < input.length; offset += 16) {
    const ciphertext = new Uint8Array(16)
    for (let byte = 0; byte < 16; byte += 1) {
      const decoded = (input[offset + byte] ^ state[0]) & 0xff
      state = keyStreamByte(state, decoded).next
      ciphertext[byte] = decoded ^ inputMask[byte]
    }
    const plaintext = decryptBlock(key, ciphertext)
    for (let byte = 0; byte < 16; byte += 1) output[offset + byte] = plaintext[byte] ^ previous[byte] ^ outputMask[byte]
    previous = ciphertext
  }
  return output
}

function decodeKeyMaterial(input: Bytes, key: Bytes, iv: Bytes, inputMask: Bytes, outputMask: Bytes): Bytes {
  const data = unmaskKeyMaterial(input)
  let state: Bytes = initialKeyStream.slice()
  for (let index = 0; index < data.length; index += 1) {
    const step = keyStreamByte(state, data[index])
    data[index] = step.output
    state = step.next
  }
  return decodeKeyMaterialBlocks(data, key, iv, inputMask, outputMask)
}

interface KeyMaterialFields {
  small: Bytes[]
  large: Bytes[]
  final: Bytes
}

function parseKeyMaterialFields(material: Bytes, positionMask: Bytes): KeyMaterialFields {
  let offset = 0
  const readByte = (): number => {
    const byte = material[offset] ^ positionMask[offset % 16]
    offset += 1
    return byte
  }
  const readField = (size: number): Bytes => {
    let length = 0
    for (let index = 0; index < 4; index += 1) length = (length << 8) | readByte()
    if (length !== size) throw new Error("sap: unexpected material field length")
    const field = new Uint8Array(size)
    for (let index = 0; index < size; index += 1) field[index] = readByte()
    return field
  }
  const small = [readField(16), readField(16), readField(16)]
  const large = [readField(576), readField(576)]
  const final = readField(16)
  while (offset < material.length) {
    if (readByte() !== 0) throw new Error("sap: unexpected material trailer")
  }
  return { small, large, final }
}

function applyByteLinearMap(columns: Bytes, value: number): number {
  let result = 0
  for (let bit = 0; bit < 8; bit += 1) {
    if (((value >> bit) & 1) !== 0) result ^= columns[bit]
  }
  return result
}

function multiply(a: number, b: number): number {
  let result = 0
  let x = a
  let y = b
  while (y > 0) {
    if ((y & 1) !== 0) result ^= x
    x = ((x << 1) ^ ((x & 128) !== 0 ? 0x1b : 0)) & 0xff
    y >>= 1
  }
  return result & 0xff
}

function aesMixColumns(block: Bytes): void {
  for (let offset = 0; offset < 16; offset += 4) {
    const column = [block[offset], block[offset + 1], block[offset + 2], block[offset + 3]]
    for (let row = 0; row < 4; row += 1) {
      block[offset + row] = multiply(column[row], 2) ^ multiply(column[(row + 1) % 4], 3) ^ column[(row + 2) % 4] ^ column[(row + 3) % 4]
    }
  }
}

interface MacKeyRoundParameters {
  wordColumns: Bytes[]
  pairColumns: Bytes[]
  constant: Bytes
}

interface MacKeyParameters {
  wordBias: Bytes
  rounds: MacKeyRoundParameters[]
}

function macParameters(): MacKeyParameters {
  let cursor = 48
  const take = (count: number): Bytes => {
    const slice = decoderConstantsBytes.slice(cursor, cursor + count)
    cursor += count
    return slice
  }
  const wordBias = take(4)
  const rounds: MacKeyRoundParameters[] = []
  for (let round = 0; round < 8; round += 1) {
    const wordColumns: Bytes[] = []
    for (let index = 0; index < 4; index += 1) wordColumns.push(take(8))
    const pairColumns: Bytes[] = []
    for (let index = 0; index < 4; index += 1) pairColumns.push(take(8))
    rounds.push({ wordColumns, pairColumns, constant: take(4) })
  }
  return { wordBias, rounds }
}

const macKeyParameters = macParameters()

function macRawRoundWords(field: Bytes, bias: Bytes): Bytes {
  const result = new Uint8Array(144)
  for (let round = 0; round < 9; round += 1) {
    for (let word = 0; word < 4; word += 1) {
      for (let byte = 0; byte < 4; byte += 1) {
        result[16 * round + 4 * word + byte] = field[macSources[round * 4 + word] + byte] ^ field[208 + 4 * ((round + word) % 4) + byte] ^ bias[byte]
      }
    }
  }
  return result
}

function expandAes128Key(key: Bytes): Bytes[] {
  const words: Bytes[] = []
  for (let index = 0; index < 4; index += 1) words.push(key.slice(index * 4, index * 4 + 4))
  let roundConstant = 1
  for (let index = 4; index < 44; index += 1) {
    let temp = words[index - 1].slice()
    if (index % 4 === 0) {
      temp = new Uint8Array([
        aesSboxBytes[temp[1]] ^ roundConstant,
        aesSboxBytes[temp[2]],
        aesSboxBytes[temp[3]],
        aesSboxBytes[temp[0]],
      ])
      roundConstant = multiply(roundConstant, 2)
    }
    const next = new Uint8Array(4)
    for (let byte = 0; byte < 4; byte += 1) next[byte] = words[index - 4][byte] ^ temp[byte]
    words.push(next)
  }
  const schedule: Bytes[] = []
  for (let round = 0; round < 11; round += 1) {
    const block = new Uint8Array(16)
    for (let index = 0; index < 4; index += 1) block.set(words[4 * round + index], 4 * index)
    schedule.push(block)
  }
  return schedule
}

function recoverMacKeyFromSecondWords(observed: Bytes[]): Bytes {
  const second: Bytes[] = Array.from({ length: 10 }, () => new Uint8Array(4))
  const first: Bytes[] = Array.from({ length: 10 }, () => new Uint8Array(4))
  for (let index = 0; index < observed.length; index += 1) second[9 - index] = observed[index].slice()
  for (let round = 3; round <= 9; round += 1) {
    for (let byte = 0; byte < 4; byte += 1) first[round][byte] = second[round][byte] ^ second[round - 1][byte]
  }
  const lastWords = (round: number): Bytes => {
    const difference = new Uint8Array(4)
    for (let byte = 0; byte < 4; byte += 1) difference[byte] = first[round + 1][byte] ^ first[round][byte]
    return new Uint8Array([
      aesInverseSboxBytes[difference[3]],
      aesInverseSboxBytes[difference[0] ^ macRconBytes[round + 1]],
      aesInverseSboxBytes[difference[1]],
      aesInverseSboxBytes[difference[2]],
    ])
  }
  const last3 = lastWords(3)
  const last4 = lastWords(4)
  let current = new Uint8Array(16)
  for (let byte = 0; byte < 4; byte += 1) {
    current[byte] = first[4][byte]
    current[4 + byte] = second[4][byte]
    current[8 + byte] = last4[byte] ^ last3[byte]
    current[12 + byte] = last4[byte]
  }
  for (let round = 4; round !== 0; round -= 1) {
    const previous = new Uint8Array(16)
    for (let byte = 4; byte < 16; byte += 1) previous[byte] = current[byte] ^ current[byte - 4]
    const transformed = new Uint8Array([
      aesSboxBytes[previous[13]] ^ macRconBytes[round],
      aesSboxBytes[previous[14]],
      aesSboxBytes[previous[15]],
      aesSboxBytes[previous[12]],
    ])
    for (let byte = 0; byte < 4; byte += 1) previous[byte] = current[byte] ^ transformed[byte]
    current = previous
  }
  const schedule = expandAes128Key(current)
  for (let index = 0; index < observed.length; index += 1) {
    const expected = schedule[9 - index].subarray(4, 8)
    for (let byte = 0; byte < 4; byte += 1) {
      if (observed[index][byte] !== expected[byte]) throw new Error("sap: material does not form an AES-128 key schedule")
    }
  }
  return current
}

function macControlProgram(field: Bytes): Bytes[] {
  const program = Array.from({ length: 16 }, () => new Uint8Array(11))
  for (let index = 0; index < 44; index += 1) {
    const source = index < 32 ? 224 + index : 192 + index - 32
    const value = field[source] ^ field[48 + index % 16]
    for (let digit = 0; digit < 4; digit += 1) {
      program[4 * (index % 4) + digit][Math.floor(index / 4)] = macWidthsBytes[(value % macDivisors[Math.floor(index / 16) * 4 + digit]) & 3]
    }
  }
  const seed = (field[193] ^ field[49]) & 15
  for (let column = 0; column < 11; column += 1) {
    let cost = 0
    for (const row of program) cost += row[column]
    for (let row = seed; cost > 32; row = (row + 5) & 15) {
      cost -= program[row][column] - 1
      program[row][column] = 1
    }
  }
  return program
}

function prepareMacPairSums(field: Bytes, masks: Bytes): Bytes {
  const program = macControlProgram(field)
  const pool = new Uint8Array(576)
  for (let stage = 0; stage < 9; stage += 1) {
    let cursor = 0
    for (let row = 0; row < 16; row += 1) {
      const width = program[row][stage + 1]
      let value = 0x66
      for (let byte = 0; byte < width; byte += 1) {
        value ^= field[pairSumsSources[stage] + cursor + byte] ^ masks[256 * stage + 16 * row + ((cursor + byte) & 15)]
      }
      pool[pairSumsOutputs[stage] + 2 * pairSumsPermutation[row] + 1] = value & 0xff
      cursor += width
    }
  }
  return pool
}

function recoverMacKey(field: Bytes, pool: Bytes, parameters: MacKeyParameters): Bytes {
  const words = macRawRoundWords(field, parameters.wordBias)
  const observed: Bytes[] = Array.from({ length: 8 }, () => new Uint8Array(4))
  for (let round = 0; round < 8; round += 1) {
    const item = parameters.rounds[round]
    const transformed = new Uint8Array(16)
    for (let byte = 0; byte < 4; byte += 1) {
      transformed[byte] = applyByteLinearMap(item.wordColumns[byte], words[16 * (8 - round) + 4 + byte])
    }
    aesMixColumns(transformed)
    for (let byte = 0; byte < 4; byte += 1) observed[round][byte] = transformed[byte] ^ item.constant[byte]
    for (let index = 0; index < 4; index += 1) {
      const address = macOffsets[round] + 2 * macPairs[index]
      const sum = (pool[address] + pool[address + 1]) & 0xff
      observed[round][macRows[index]] ^= applyByteLinearMap(item.pairColumns[index], sum)
    }
  }
  return recoverMacKeyFromSecondWords(observed)
}

interface SessionKeys {
  mac: Bytes
  profile: Bytes
}

function decodeSessionKeys(encoded: Bytes, loaderKey: Bytes, loaderIv: Bytes, expectedNonce: Bytes): SessionKeys {
  const logical = decodeKeyMaterial(encoded, loaderKey, loaderIv, inputMaskBytes, outputMaskBytes)
  const fields = parseKeyMaterialFields(logical, positionMaskBytes)
  let difference = 0
  for (let byte = 0; byte < 16; byte += 1) difference |= fields.final[byte] ^ expectedNonce[byte]
  if (difference !== 0) throw new Error("sap: reply does not match the setup nonce")
  const pool = prepareMacPairSums(fields.large[1], macPairMasksBytes)
  return { mac: recoverMacKey(fields.large[1], pool, macKeyParameters), profile: fields.small[2] }
}

function makeProfileCertificate(): Bytes {
  const out = new Uint8Array(256)
  for (let index = 0; index < out.length; index += 1) out[index] = profilePatternBytes[index % profilePatternBytes.length]
  return out
}

function makeProfileInfo(entropy: Bytes): Bytes {
  return entropy.slice(0, 16 + (entropy[32] % 17))
}

function makeSessionBlob(certificate: Bytes, profileInfo: Bytes, profileKey: Bytes, serverTicket: Bytes, deviceType: number): Bytes {
  const length = (432 + profileInfo.length + 15) & ~15
  const result = new Uint8Array(length)
  let offset = 0
  const append = (value: Bytes): void => {
    result.set(value, offset)
    offset += value.length
  }
  const appendLength = (value: number): void => {
    result.set(be32(value), offset)
    offset += 4
  }
  result[offset] = 3
  offset += 1
  appendLength(deviceType)
  appendLength(certificate.length)
  append(certificate)
  appendLength(profileInfo.length)
  const block = new Uint8Array(16)
  block.set(profileInfo.slice(0, 16))
  append(aes128EcbEncrypt(profileKey, block))
  append(profileInfo.slice(16))
  appendLength(serverTicket.length)
  append(serverTicket)
  return result
}

function requestAuthenticator(sessionKey: Bytes, nonce: Bytes, sessionBlob: Bytes, body: Bytes): Bytes {
  const digest = sha1(concatBytes(sessionBlob, body))
  const message = new Uint8Array(32)
  message.set(digest)
  let previous: Bytes = nonce.slice()
  for (let offset = 0; offset < 32; offset += 16) {
    for (let byte = 0; byte < 16; byte += 1) previous[byte] ^= message[offset + byte]
    previous = aes128EcbDecrypt(sessionKey, previous)
  }
  return previous
}

function assembleSignature(nonce: Bytes, authenticator: Bytes, sessionBlob: Bytes): Bytes {
  const result = new Uint8Array(37 + sessionBlob.length)
  result[0] = 2
  result.set(nonce, 1)
  result.set(authenticator, 17)
  result.set(be32(sessionBlob.length), 33)
  result.set(sessionBlob, 37)
  return result
}

export interface SapEntropy {
  initial: Bytes
  profile: Bytes
}

export function randomSapEntropy(): SapEntropy {
  return { initial: randomBytes(104), profile: randomBytes(33) }
}

export class SapAndroidSession {
  private readonly requestBytes: Bytes
  private readonly certificate: Bytes
  private readonly profileInfo: Bytes
  private readonly loader: Bytes
  private readonly setupNonce: Bytes
  private blob: Bytes | null = null
  private mac: Bytes | null = null

  constructor(certificateContainer: Bytes, entropy: SapEntropy = randomSapEntropy()) {
    const parsed = certificateParameters(certificateContainer)
    const data = entropy.initial
    this.certificate = makeProfileCertificate()
    this.loader = data.slice(56, 72)
    this.setupNonce = data.slice(72, 88)
    this.profileInfo = makeProfileInfo(entropy.profile)
    const oaep = encodeInitialOaep(data.slice(0, 36), data.slice(36, 56))
    const rsa = rsaPublic(oaep, parsed.modulus)
    const ciphertext = encryptInitialPayload(this.loader, this.setupNonce, payloadPaddingBytes, data.slice(0, 16), data.slice(88, 104), DEVICE_TYPE)
    this.requestBytes = assembleInitialRequest(parsed.identifier, rsa, data.slice(88, 104), ciphertext, data.slice(16, 36))
  }

  get request(): Bytes {
    return this.requestBytes
  }

  get ready(): boolean {
    return this.blob !== null
  }

  finish(reply: Bytes): void {
    if (this.blob !== null) throw new Error("sap: session is already completed")
    if (reply.length !== 1428 || reply[0] !== 2 || reply[17] !== 0 || reply[18] !== 0 || reply[19] !== 4 || reply[20] !== 0xe0) {
      throw new Error("sap: unsupported setup reply framing")
    }
    const keys = decodeSessionKeys(reply.slice(21, 1269), this.loader, reply.slice(1, 17), this.setupNonce)
    this.blob = makeSessionBlob(this.certificate, this.profileInfo, keys.profile, reply.slice(1269), DEVICE_TYPE)
    this.mac = keys.mac
  }

  sign(body: Bytes): Bytes {
    if (this.blob === null || this.mac === null) throw new Error("sap: session is not established")
    const nonce = randomBytes(16)
    return assembleSignature(nonce, requestAuthenticator(this.mac, nonce, this.blob, body), this.blob)
  }
}
