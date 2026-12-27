import { type Bytes } from "../../encoding"
import { aes128CbcDecrypt, aes128EcbDecrypt, aes128EcbEncrypt, sha1 } from "../../crypto"

export const TAG_R1 = 0xea74c4645d5efee9n
export const TAG_ENCRYPTED_CK = 0x58b38165af0e3d5an
export const TAG_EXTENDED_CK = 0x657f8b8da628ef83n
export const TAG_SESSION_KEY_VERSION_USED = 0x42ca089e8e9fa924n
export const TAG_DURATION_CK = 0x47acf6a418cd091an
export const TAG_HDCP = 0x2e52f1530d8ddb4an
export const TAG_SECURITY_LEVEL_REQUIRED = 0x644cb1dac0313250n
export const TAG_OFFLINE_KEY = 0x30e6b3d5c9f27a11n

const HEADER_LEN = 28
const SLAB_HEADER_LEN = 16

function readU32(bytes: Bytes, offset: number): number {
  return (((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0)
}

function readU64(bytes: Bytes, offset: number): bigint {
  let value = 0n
  for (let index = 0; index < 8; index += 1) value = (value << 8n) | BigInt(bytes[offset + index])
  return value
}

export interface CkcMessage {
  version: number
  reserved: number
  iv: Bytes
  payload: Bytes
}

export interface CkcSlab {
  tag: bigint
  value: Bytes
  total: number
}

export function parseCkc(data: Bytes): CkcMessage {
  if (data.length < HEADER_LEN) throw new Error("fairplay: CKC is shorter than its header")
  const version = readU32(data, 0)
  const reserved = readU32(data, 4)
  const iv = data.slice(8, 24)
  const payloadLength = readU32(data, 24)
  if (payloadLength % 16 !== 0) throw new Error("fairplay: CKC payload is not 16-byte aligned")
  const expected = HEADER_LEN + payloadLength
  if (data.length !== expected) throw new Error("fairplay: CKC length does not match its declared payload")
  return { version, reserved, iv, payload: data.slice(HEADER_LEN) }
}

export function parseSlabs(buffer: Bytes): CkcSlab[] {
  const slabs: CkcSlab[] = []
  let offset = 0
  while (offset < buffer.length) {
    if (buffer.length - offset < SLAB_HEADER_LEN) throw new Error("fairplay: truncated CKC TLV header")
    const tag = readU64(buffer, offset)
    const total = readU32(buffer, offset + 8)
    const vlen = readU32(buffer, offset + 12)
    if (total % 16 !== 0) throw new Error(`fairplay: CKC TLV total is not 16-byte aligned (0x${tag.toString(16)})`)
    if (vlen > total) throw new Error(`fairplay: CKC TLV value is longer than its block (0x${tag.toString(16)})`)
    const end = offset + SLAB_HEADER_LEN + total
    if (end > buffer.length) throw new Error("fairplay: CKC TLV overruns the buffer")
    slabs.push({ tag, value: buffer.slice(offset + SLAB_HEADER_LEN, offset + SLAB_HEADER_LEN + vlen), total })
    offset = end
  }
  return slabs
}

export function ckcWrapKey(r1: Bytes, antiReplaySeed: Bytes): Bytes {
  if (antiReplaySeed.length !== 16) throw new Error("fairplay: anti-replay seed must be 16 bytes")
  if (r1.length === 0) throw new Error("fairplay: R1 is empty")
  return aes128EcbEncrypt(sha1(r1).subarray(0, 16), antiReplaySeed)
}

export interface CkcMaterial {
  r1: Bytes
  antiReplaySeed: Bytes
  sk: Bytes
}

function decryptCkcSlabs(ckc: CkcMessage, r1: Bytes, antiReplaySeed: Bytes): CkcSlab[] {
  const wrapKey = ckcWrapKey(r1, antiReplaySeed)
  const plaintext = aes128CbcDecrypt(wrapKey, ckc.iv, ckc.payload)
  const slabs = parseSlabs(plaintext)
  const r1Slab = slabs.find(slab => slab.tag === TAG_R1)
  if (r1Slab !== undefined && (r1Slab.value.length !== r1.length || r1Slab.value.some((byte, index) => byte !== r1[index]))) {
    throw new Error("fairplay: CKC R1 does not echo the SPC R1")
  }
  return slabs
}

export interface CkcKey {
  key: Bytes
  iv: Bytes
}

export function unwrapCkc(ckc: CkcMessage, material: CkcMaterial): CkcKey {
  if (material.sk.length !== 16) throw new Error("fairplay: session key must be 16 bytes")
  const slabs = decryptCkcSlabs(ckc, material.r1, material.antiReplaySeed)
  const encrypted = slabs.find(slab => slab.tag === TAG_ENCRYPTED_CK)
  if (encrypted === undefined) {
    if (slabs.some(slab => slab.tag === TAG_EXTENDED_CK)) {
      throw new Error("fairplay: CKC uses the extended video key format instead of v1 EncryptedCK")
    }
    throw new Error("fairplay: CKC has no EncryptedCK block")
  }
  if (encrypted.value.length !== 32) throw new Error("fairplay: EncryptedCK must hold a 16-byte IV and a 16-byte parcel")
  return {
    key: aes128EcbDecrypt(material.sk, encrypted.value.subarray(16, 32)),
    iv: encrypted.value.slice(0, 16),
  }
}
