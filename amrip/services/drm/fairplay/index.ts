import { fromBase64, randomBytes, type Bytes } from "../../encoding"
import { parseCkc, unwrapCkc, type CkcMaterial } from "./ckc"
import { generateSpc } from "./generator"

export interface FairPlayChallenge {
  data: Bytes
  sessionKey: Bytes
  r1: Bytes
  antiReplaySeed: Bytes
}

export interface FairPlayKey {
  key: Bytes
  iv: Bytes
}

function validAdamId(value: string | number | bigint): bigint {
  const text = typeof value === "bigint" ? value.toString() : String(value)
  if (!/^[0-9]{1,20}$/.test(text)) throw new Error("fairplay: adamId must be a numeric catalog media ID")
  const id = BigInt(text)
  if (id <= 0n || id > 0xffffffffffffffffn) throw new Error("fairplay: adamId is out of range")
  return id
}

function validKeyUri(keyUri: string): string {
  if (!keyUri.startsWith("skd://") || keyUri.length <= 6 || keyUri.length > 8192 || !/^[\x21-\x7e]+$/.test(keyUri)) {
    throw new Error("fairplay: keyUri must be a printable skd:// URI")
  }
  return keyUri
}

export function buildChallenge(certDer: Bytes, keyUri: string, adamId: string | number | bigint): FairPlayChallenge {
  const sessionKey = randomBytes(16)
  const r1 = randomBytes(44)
  const result = generateSpc({ certDer, keyUri: validKeyUri(keyUri), adamId: validAdamId(adamId), sk: sessionKey, r1 })
  return { data: result.data, sessionKey, r1, antiReplaySeed: result.antiReplaySeed }
}

export function unwrapCkcKey(ckcBase64: string, material: CkcMaterial): FairPlayKey {
  const message = parseCkc(fromBase64(ckcBase64))
  if (message.version !== 1) throw new Error("fairplay: unsupported CKC version")
  return unwrapCkc(message, material)
}
