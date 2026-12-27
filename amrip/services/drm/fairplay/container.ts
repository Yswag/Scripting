import { aes128CbcEncrypt, modPow, sha1, sha256 } from "../../crypto"
import { bigIntToBytes, bytesToBigInt, concatBytes, randomBytes, writeBe32, type Bytes } from "../../encoding"

export const SPC_V2_VERSION = 2
export const SPC_V2_RESERVED = 0
export const SPC_V2_HEADER_LEN = 304

const LEN_DATA_IV = 16
const LEN_SPCK = 16
const LEN_WRAPPED_KEY = 256
const LEN_CERT_HASH = 20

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

export function splitDerCerts(bundle: Bytes): Array<{ offset: number; der: Bytes }> {
  if (bundle.length === 0) throw new Error("fairplay: empty certificate buffer")
  const out: Array<{ offset: number; der: Bytes }> = []
  let offset = 0
  while (offset < bundle.length) {
    if (offset + 2 > bundle.length || bundle[offset] !== 0x30) throw new Error(`fairplay: expected DER sequence at offset ${offset}`)
    const lengthByte = bundle[offset + 1]
    let elementLength = 0
    if ((lengthByte & 0x80) !== 0) {
      const octets = lengthByte & 0x7f
      if (octets === 0 || offset + 2 + octets > bundle.length) throw new Error(`fairplay: invalid DER length at offset ${offset}`)
      let bodyLength = 0
      for (let index = 0; index < octets; index += 1) bodyLength = (bodyLength << 8) | bundle[offset + 2 + index]
      elementLength = 2 + octets + bodyLength
    } else {
      elementLength = 2 + lengthByte
    }
    if (offset + elementLength > bundle.length) throw new Error(`fairplay: truncated DER certificate at offset ${offset}`)
    out.push({ offset, der: bundle.slice(offset, offset + elementLength) })
    offset += elementLength
  }
  return out
}

function bitLength(bytes: Bytes): number {
  let index = 0
  while (index < bytes.length && bytes[index] === 0) index += 1
  if (index === bytes.length) return 0
  const first = bytes[index]
  let bits = 0
  let candidate = first
  while (candidate > 0) {
    bits += 1
    candidate >>= 1
  }
  return (bytes.length - index - 1) * 8 + bits
}

function rsaPublicKeyFromDer(der: Bytes): { modulus: Bytes; modulusBits: number } | null {
  const certificate = derRead(der, 0).node
  if (certificate.tag !== 0x30) return null
  const certificateChildren = derChildren(certificate.value)
  if (certificateChildren.length === 0) return null
  const tbs = derChildren(certificateChildren[0].value)
  for (const child of tbs) {
    if (child.tag !== 0x30) continue
    const inner = derChildren(child.value)
    if (inner.length < 2 || inner[0].tag !== 0x30 || inner[1].tag !== 0x03) continue
    const bits = inner[1].value
    if (bits.length < 2 || bits[0] !== 0) continue
    const rsaSequence = derChildren(derRead(bits, 1).node.value)
    if (rsaSequence.length < 2 || rsaSequence[0].tag !== 0x02 || rsaSequence[1].tag !== 0x02) continue
    return { modulus: rsaSequence[0].value, modulusBits: bitLength(rsaSequence[0].value) }
  }
  return null
}

export interface FairPlayLeafCertificate {
  der: Bytes
  sha1: Bytes
  modulus: Bytes
}

export function selectLeafCertificate(certDer: Bytes): FairPlayLeafCertificate {
  const entries = splitDerCerts(certDer)
  let selected: FairPlayLeafCertificate | null = null
  for (const entry of entries) {
    const key = rsaPublicKeyFromDer(entry.der)
    if (key !== null && key.modulusBits === 2048) {
      selected = { der: entry.der, sha1: sha1(entry.der), modulus: key.modulus }
    }
  }
  if (selected === null) throw new Error("fairplay: no RSA-2048 leaf certificate found in bundle")
  return selected
}

function mgf1Sha256(seed: Bytes, length: number): Bytes {
  const output = new Uint8Array(length)
  let filled = 0
  for (let counter = 0; filled < length; counter += 1) {
    const block = new Uint8Array(seed.length + 4)
    block.set(seed, 0)
    writeBe32(block, seed.length, counter)
    const digest = sha256(block)
    const count = Math.min(digest.length, length - filled)
    output.set(digest.subarray(0, count), filled)
    filled += count
  }
  return output
}

function encodeOaepSha256(message: Bytes, seed: Bytes): Bytes {
  const hashLength = 32
  const keyLength = 256
  const databaseLength = keyLength - hashLength - 1
  if (message.length > databaseLength - hashLength - 1 || seed.length !== hashLength) {
    throw new Error("fairplay: invalid OAEP-SHA256 input")
  }
  const database = new Uint8Array(databaseLength)
  database.set(sha256(new Uint8Array(0)), 0)
  database[databaseLength - message.length - 1] = 1
  database.set(message, databaseLength - message.length)
  const databaseMask = mgf1Sha256(seed, databaseLength)
  for (let index = 0; index < databaseLength; index += 1) database[index] ^= databaseMask[index]
  const seedMask = mgf1Sha256(database, hashLength)
  const maskedSeed = new Uint8Array(hashLength)
  for (let index = 0; index < hashLength; index += 1) maskedSeed[index] = seed[index] ^ seedMask[index]
  return concatBytes(new Uint8Array([0]), maskedSeed, database)
}

export function rsaOaepSha256Encrypt(modulusDer: Bytes, plaintext: Bytes): Bytes {
  const modulus = bytesToBigInt(modulusDer)
  if (modulusDer.length < 256) throw new Error("fairplay: RSA modulus must be at least 2048 bits")
  const encoded = encodeOaepSha256(plaintext, randomBytes(32))
  if (bytesToBigInt(encoded) >= modulus) throw new Error("fairplay: RSA input exceeds modulus")
  return bigIntToBytes(modPow(bytesToBigInt(encoded), 65537n, modulus), 256)
}

export function buildSpc(tllvBytes: Bytes, certDer: Bytes, spck?: Bytes, dataIv?: Bytes): Bytes {
  if (tllvBytes.length === 0 || tllvBytes.length % 16 !== 0) {
    throw new Error(`fairplay: TLLV length must be a positive multiple of 16, got ${tllvBytes.length}`)
  }
  const key = spck ?? randomBytes(LEN_SPCK)
  const iv = dataIv ?? randomBytes(LEN_DATA_IV)
  if (key.length !== LEN_SPCK) throw new Error(`fairplay: spck must be ${LEN_SPCK} bytes, got ${key.length}`)
  if (iv.length !== LEN_DATA_IV) throw new Error(`fairplay: dataIv must be ${LEN_DATA_IV} bytes, got ${iv.length}`)
  const leaf = selectLeafCertificate(certDer)
  const wrappedKey = rsaOaepSha256Encrypt(leaf.modulus, key)
  const payload = aes128CbcEncrypt(key, iv, tllvBytes)
  const header = new Uint8Array(SPC_V2_HEADER_LEN)
  writeBe32(header, 0, SPC_V2_VERSION)
  writeBe32(header, 4, SPC_V2_RESERVED)
  header.set(iv, 8)
  header.set(wrappedKey, 24)
  header.set(leaf.sha1, 280)
  writeBe32(header, 300, payload.length)
  return concatBytes(header, payload)
}

export function certSha1(certDer: Bytes): Bytes {
  return selectLeafCertificate(certDer).sha1
}
