import { concatBytes, fromHex, type Bytes } from "../../encoding"
import { aes128CbcEncrypt } from "../../crypto"
import { selectLeafCertificate } from "./container"
import type { RandBytes } from "./rng"
import { ALL_SEMANTIC_TAGS, type PaddingBlockSpec, type StreamLayout } from "./tllv"

const K_EXT = fromHex("f715c8febb21243c64c45613cf9242d5")
const IV_EXT = fromHex("3a27b20fcb62675af49a43a879178f67")
const EXT_AUTH_CONST8 = fromHex("0a0e000000000006")
const EXT_AUTH_TAIL_LEN_BE = new Uint8Array([0, 0, 0, 32])

export interface ExtDeviceAuthOptions {
  nonce16?: Bytes
  tail32?: Bytes
  rng?: RandBytes
}

export function buildExtDeviceAuthBody(certDer: Bytes, options: ExtDeviceAuthOptions = {}): Bytes {
  const rng = options.rng
  const nonce16 = options.nonce16 ?? (rng === undefined ? undefined : rng.randbytes(16))
  const tail32 = options.tail32 ?? (rng === undefined ? undefined : rng.randbytes(32))
  if (nonce16 === undefined || tail32 === undefined) throw new Error("fairplay: nonce16 and tail32 need a random source")
  if (nonce16.length !== 16) throw new Error(`fairplay: nonce16 must be 16 bytes, got ${nonce16.length}`)
  if (tail32.length !== 32) throw new Error(`fairplay: tail32 must be 32 bytes, got ${tail32.length}`)
  const certHash = selectLeafCertificate(certDer).sha1
  const plaintext = concatBytes(nonce16, EXT_AUTH_CONST8, certHash, EXT_AUTH_TAIL_LEN_BE, tail32)
  return aes128CbcEncrypt(K_EXT, IV_EXT, plaintext)
}

function sampleSemanticPadLen(vlen: number, rng: RandBytes): number {
  const extraBlocks = rng.randbytes(1)[0] % 12
  const basePad = 16 - (vlen % 16)
  return basePad + 16 * extraBlocks
}

function sampleGapDecoys(rng: RandBytes): Array<[number, number]> {
  const budgetBlocks = rng.randbytes(1)[0] % 25
  if (budgetBlocks < 2) return []
  const remainder = rng.randbytes(1)[0] % 16
  let remainingBlocks = budgetBlocks
  const out: Array<[number, number]> = []
  while (remainingBlocks >= 2) {
    const maxBody = remainingBlocks - 1
    let totalBlocks = maxBody
    if (remainingBlocks > 3) {
      const draw = rng.randbytes(1)[0]
      let k = 1 + (draw % maxBody)
      if (remainingBlocks - (1 + k) === 1) k = maxBody
      totalBlocks = k
    }
    const valueBlocks = rng.randbytes(1)[0] % totalBlocks
    out.push([totalBlocks * 16, valueBlocks * 16 + remainder])
    remainingBlocks -= 1 + totalBlocks
  }
  return out
}

const SEMANTIC_VALUE_LENGTHS = [
  20, 16, 0, 8, 4, 4, 16, 88, 64, 8, 8, 16, 8, 40, 16, 16, 16, 112, 21,
]

export function sampleDefaultLayout(keyUriLength: number, rng: RandBytes): StreamLayout {
  const semanticTotals = new Map<bigint, number>()
  const gapsBefore: Array<PaddingBlockSpec[] | number> = [[]]
  let padsBeforeRr = 0
  let tailGap: PaddingBlockSpec[] = []
  for (let semanticIndex = 0; semanticIndex < ALL_SEMANTIC_TAGS.length; semanticIndex += 1) {
    const tag = ALL_SEMANTIC_TAGS[semanticIndex]
    const valueLength = semanticIndex === 2 ? keyUriLength : SEMANTIC_VALUE_LENGTHS[semanticIndex]
    const padLength = sampleSemanticPadLen(valueLength, rng)
    semanticTotals.set(tag, valueLength + padLength)
    let gapPads = sampleGapDecoys(rng)
    if (semanticIndex === 7) {
      while (padsBeforeRr + gapPads.length < 5) {
        const extra = sampleGapDecoys(rng)
        const additions = extra.length > 0 ? extra : [[32, rng.randbytes(1)[0] % 16] as [number, number]]
        gapPads = gapPads.concat(additions)
      }
    }
    const specs: PaddingBlockSpec[] = gapPads.map(([total, vlen]) => ({ total, vlen }))
    if (semanticIndex < 18) gapsBefore.push(specs)
    else tailGap = specs
    if (semanticIndex < 8) padsBeforeRr += specs.length
  }
  return { semanticTotals, gapsBefore, tailGap, returnRequestDecoyCount: 5, includeSegment2: true }
}
