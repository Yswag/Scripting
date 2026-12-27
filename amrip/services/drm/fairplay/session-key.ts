import { fromHex, type Bytes } from "../../encoding"
import { aes128CbcDecrypt, aes128CbcEncrypt, aes128EcbEncrypt, sha1 } from "../../crypto"
import { systemRandom, type RandBytes } from "./rng"

const TAIL27 = fromHex("80d35ce97a0fa845e68b34e1924700bd7e430cd9aa7f583516fbe4")
const STAGE3_INIT = fromHex("0506899edfbe481c974f0add1b1872a5")
const K3 = fromHex("2c272cab2d8c32fcacb3a4aa37534563")

const STAGE3_SBOX = fromHex(
  "FD64210EBA8CBFD7EE798663162BCD7A" +
  "F525C014A580520BDCD8B7137EC12F2A" +
  "56041B4CF8542ECE3BA8E8F1036BEDFE" +
  "583787DA93B6C9500FA1356066726ADF" +
  "329442E378E55FB019D9F01517B1EAA9" +
  "71730D773192CC44E2F97C059E979DC8" +
  "C3065D435C856FBC3DF3D2AB09005B51" +
  "1CB85AE48338C2D3A7268E70C718CBBD" +
  "742DBE7FEF57D199E66DE9D09B40A3DD" +
  "CF9069CA48D4A6B9118FB4AC7BD559B2" +
  "84556765911E3F821F1D079F458D34EB" +
  "E7C6886836755346AE89F702F4413398" +
  "C512A4A2AD0A4D10B5FB08E00195223C" +
  "AF3E962923FF49F6BBFAEC249A0CE120" +
  "6C61289C2C76FCD64EC48BF24F47DB4B" +
  "274ADE308AAA6EB35E3AA08139627D1A",
)

export function stage1(r2: Bytes): Bytes {
  if (r2.length !== 21) throw new Error(`fairplay: R2 must be 21 bytes, got ${r2.length}`)
  const input = new Uint8Array(48)
  input.set(r2, 0)
  input.set(TAIL27, 21)
  return sha1(input).subarray(0, 16)
}

export function stage3(r2: Bytes): Bytes {
  if (r2.length !== 21) throw new Error(`fairplay: R2 must be 21 bytes, got ${r2.length}`)
  const buffer = new Uint8Array(48)
  buffer.set(r2, 0)
  buffer.set(TAIL27, 21)
  let state = STAGE3_INIT.slice()
  for (let round = 0; round < 47; round += 1) {
    const c = buffer[round]
    const next = new Uint8Array(16)
    for (let index = 0; index < 16; index += 1) next[index] = STAGE3_SBOX[state[index] ^ c]
    state = next
  }
  const last = buffer[47]
  const out = new Uint8Array(16)
  for (let index = 0; index < 16; index += 1) out[index] = state[index] ^ last
  return out
}

export function stage5(h16: Bytes): Bytes {
  if (h16.length !== 16) throw new Error(`fairplay: H16 must be 16 bytes, got ${h16.length}`)
  return aes128EcbEncrypt(K3, h16)
}

export function dfunc(r2: Bytes): Bytes {
  const h16 = stage1(r2)
  const s3 = stage3(r2)
  const y = stage5(h16)
  const out = new Uint8Array(16)
  for (let index = 0; index < 16; index += 1) out[index] = y[index] ^ s3[index]
  return out
}

export interface SessionKeyOptions {
  sk?: Bytes
  hu?: Bytes
  r1?: Bytes
  iv?: Bytes
  integrity?: Bytes
  rng?: RandBytes
}

export interface SessionKeyMaterial {
  sessionKeyR1: Bytes
  integrity: Bytes
  sk: Bytes
  hu: Bytes
  r1: Bytes
  iv: Bytes
}

function requireLength(value: Bytes, length: number, name: string): Bytes {
  if (value.length !== length) throw new Error(`fairplay: ${name} must be ${length} bytes, got ${value.length}`)
  return value
}

export function buildSessionKeyR1(r2: Bytes, options: SessionKeyOptions = {}): SessionKeyMaterial {
  if (r2.length !== 21) throw new Error(`fairplay: R2 must be 21 bytes, got ${r2.length}`)
  const rng = options.rng ?? systemRandom
  const sk = requireLength(options.sk ?? rng.randbytes(16), 16, "SK")
  const hu = requireLength(options.hu ?? rng.randbytes(20), 20, "HU")
  const r1 = requireLength(options.r1 ?? rng.randbytes(44), 44, "R1")
  const iv = requireLength(options.iv ?? rng.randbytes(16), 16, "IV")
  const integrity = requireLength(options.integrity ?? rng.randbytes(16), 16, "Integrity")
  const dask = dfunc(r2)
  const plaintext = new Uint8Array(96)
  plaintext.set(sk, 0)
  plaintext.set(hu, 16)
  plaintext.set(r1, 36)
  plaintext.set(integrity, 80)
  const ciphertext = aes128CbcEncrypt(dask, iv, plaintext)
  const sessionKeyR1 = new Uint8Array(112)
  sessionKeyR1.set(iv, 0)
  sessionKeyR1.set(ciphertext, 16)
  return { sessionKeyR1, integrity, sk, hu, r1, iv }
}

export function verifySessionKeyR1(r2: Bytes, sessionKeyR1: Bytes, integrity: Bytes): boolean {
  if (sessionKeyR1.length !== 112) throw new Error(`fairplay: SessionKeyR1 must be 112 bytes, got ${sessionKeyR1.length}`)
  if (integrity.length !== 16) throw new Error(`fairplay: integrity must be 16 bytes, got ${integrity.length}`)
  const plaintext = aes128CbcDecrypt(dfunc(r2), sessionKeyR1.subarray(0, 16), sessionKeyR1.subarray(16, 112))
  for (let index = 0; index < 16; index += 1) {
    if (plaintext[80 + index] !== integrity[index]) return false
  }
  return true
}
