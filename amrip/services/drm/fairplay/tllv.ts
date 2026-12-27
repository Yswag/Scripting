import { concatBytes, encodeUtf8, type Bytes } from "../../encoding"
import { be32, be64 } from "../../encoding"
import type { RandBytes } from "./rng"

export const TAG_SECURITY_LEVEL_REPORT = 0xb18ee16ea50f6c02n
export const TAG_ANTI_REPLAY_SEED = 0x89c90f12204106b2n
export const TAG_ASSET_ID = 0x1bf7f53f5d5d5a1fn
export const TAG_TRANSACTION_ID = 0x47aa7ad3440577den
export const TAG_PROTOCOL_VERSION_USED = 0x5d81bcbcc7f61703n
export const TAG_PROTOCOL_VERSIONS_SUPPORTED = 0x67b8fb79ecce1a13n
export const TAG_EXT_CLIENT_VERSION = 0x90ac153dacff0416n
export const TAG_EXT_DEVICE_AUTH_BLOCK = 0x82c2a59e989cd817n
export const TAG_RETURN_REQUEST = 0x19f9d4e5ab7609cbn
export const TAG_STREAMING_INDICATOR = 0xabb0256a31843974n
export const TAG_EXT_BUILD_CAPABILITY = 0xa8f47e43af7e84e8n
export const TAG_MEDIA_PLAYBACK_STATE = 0xeb8efdf2b25ab3a0n
export const TAG_EXT_SESSION_NONCE = 0xc392ec5891efa7d0n
export const TAG_OFFLINE_SYNC = 0x77966de1dc1083adn
export const TAG_CLIENT_CAPABILITIES = 0x9c02af3253c07fb2n
export const TAG_DEVICE_INFO = 0xd43fc6abc596aae7n
export const TAG_SESSION_KEY_R1_INTEGRITY = 0xb349d4809e910687n
export const TAG_SESSION_KEY_R1 = 0x3d1a10b8bffac2ecn
export const TAG_R2 = 0x71b5595ac1521133n

const SEGMENT1_TAGS: bigint[] = [
  TAG_SECURITY_LEVEL_REPORT,
  TAG_ANTI_REPLAY_SEED,
  TAG_ASSET_ID,
  TAG_TRANSACTION_ID,
  TAG_PROTOCOL_VERSION_USED,
  TAG_PROTOCOL_VERSIONS_SUPPORTED,
  TAG_EXT_CLIENT_VERSION,
  TAG_EXT_DEVICE_AUTH_BLOCK,
  TAG_RETURN_REQUEST,
  TAG_STREAMING_INDICATOR,
  TAG_EXT_BUILD_CAPABILITY,
  TAG_MEDIA_PLAYBACK_STATE,
  TAG_EXT_SESSION_NONCE,
  TAG_OFFLINE_SYNC,
  TAG_CLIENT_CAPABILITIES,
  TAG_DEVICE_INFO,
]

const SEGMENT2_TAGS: bigint[] = [TAG_SESSION_KEY_R1_INTEGRITY, TAG_SESSION_KEY_R1, TAG_R2]

export const ALL_SEMANTIC_TAGS: bigint[] = [...SEGMENT1_TAGS, ...SEGMENT2_TAGS]

const KNOWN_TAG_SET = new Set<bigint>(ALL_SEMANTIC_TAGS)

const MAX_U64 = 0xffffffffffffffffn

function u64(value: bigint): Bytes {
  return be64(value & MAX_U64)
}

function readU32(bytes: Bytes, offset: number): number {
  return (((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0)
}

function readU64(bytes: Bytes, offset: number): bigint {
  let value = 0n
  for (let index = 0; index < 8; index += 1) value = (value << 8n) | BigInt(bytes[offset + index])
  return value
}

const CONST_SECURITY_LEVEL_REPORT = concatBytes(be32(1), be32(0), u64(0x32f0004966a5c4f8n), be32(0))
const CONST_PROTOCOL_VERSION_USED = be32(1)
const CONST_PROTOCOL_VERSIONS_SUPPORTED = be32(1)
const CONST_EXT_CLIENT_VERSION = concatBytes(u64(1n), u64(10n))
const CONST_EXT_DEVICE_AUTH_HEADER = concatBytes(be32(2), be32(0x50))
const CONST_RETURN_REQUEST_FIXED_TAGS = concatBytes(u64(TAG_ASSET_ID), u64(TAG_TRANSACTION_ID), u64(TAG_EXT_SESSION_NONCE))
const CONST_EXT_BUILD_CAPABILITY = u64(0x000000018a447b20n)
const CONST_OFFLINE_SYNC_VERSION = be32(0)
const CONST_CLIENT_CAPABILITIES = concatBytes(u64(0n), u64(0x5fn))
const CONST_DEVICE_INFO = concatBytes(u64(0x61f568a4799cef9bn), u64(1n))

export const CONST_PLAYBACK_STATE_READY_TO_START = 0xf4dee5a2
export const CONST_PLAYBACK_STATE_UNREGISTERED = 0x5991bf20

export interface PaddingBlockSpec {
  total: number
  vlen: number
  tag?: bigint
}

export interface StreamLayout {
  semanticTotals: Map<bigint, number>
  gapsBefore: Array<PaddingBlockSpec[] | number>
  tailGap: PaddingBlockSpec[] | number
  returnRequestDecoyCount: number
  includeSegment2: boolean
  truncateToBytes?: number
  rawGapFillByte?: number
}

export function align16Min(vlen: number): number {
  if (vlen === 0) return 16
  return (vlen + 15) & ~15
}

export function randU32(rng: RandBytes): number {
  return readU32(rng.randbytes(4), 0)
}

export function randInt(rng: RandBytes, lo: number, hi: number): number {
  const span = hi - lo + 1
  if (span <= 1) return lo
  return lo + (randU32(rng) % span)
}

function randDecoyTag(rng: RandBytes, used: Set<bigint>): bigint {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    let tag = readU64(rng.randbytes(8), 0)
    if (attempt > 0) tag = (tag ^ ((BigInt(attempt) * 0x9e3779b97f4a7c15n) & MAX_U64)) & MAX_U64
    if (!KNOWN_TAG_SET.has(tag) && !used.has(tag) && tag !== 0n) {
      used.add(tag)
      return tag
    }
  }
  let tag = (0x5a5a5a5a5a5a5a5an ^ BigInt(used.size)) & MAX_U64
  while (KNOWN_TAG_SET.has(tag) || used.has(tag) || tag === 0n) tag = (tag + 1n) & MAX_U64
  used.add(tag)
  return tag
}

function packTllv(tag: bigint, value: Bytes, total: number, rng: RandBytes): Bytes {
  const vlen = value.length
  if (total % 16 !== 0) throw new Error(`fairplay: TLLV 0x${tag.toString(16)} total=${total} is not a multiple of 16`)
  if (total < vlen) throw new Error(`fairplay: TLLV 0x${tag.toString(16)} total=${total} < vlen=${vlen}`)
  const padLength = total - vlen
  const pad = padLength > 0 ? rng.randbytes(padLength) : new Uint8Array(0)
  return concatBytes(u64(tag), be32(total), be32(vlen), value, pad)
}

function generateDefaultLayout(rng: RandBytes, emittedTags: bigint[], returnRequestDecoyCount: number): StreamLayout {
  const gapsBefore: Array<PaddingBlockSpec[] | number> = []
  for (let index = 0; index < emittedTags.length; index += 1) {
    if (index === 0) {
      gapsBefore.push([])
      continue
    }
    const decoyCount = index <= 8 ? randInt(rng, 1, 3) : randInt(rng, 0, 3)
    const specs: PaddingBlockSpec[] = []
    for (let decoy = 0; decoy < decoyCount; decoy += 1) {
      const vlen = randInt(rng, 0, 80)
      const extra = randInt(rng, 0, 6) * 16
      specs.push({ total: align16Min(vlen) + extra, vlen })
    }
    gapsBefore.push(specs)
  }
  const returnRequestIndex = emittedTags.indexOf(TAG_RETURN_REQUEST)
  if (returnRequestIndex > 0) {
    let preceding = 0
    for (const gap of gapsBefore.slice(0, returnRequestIndex + 1)) if (Array.isArray(gap)) preceding += gap.length
    while (preceding < returnRequestDecoyCount) {
      const vlen = randInt(rng, 4, 48)
      const gap = gapsBefore[1]
      if (Array.isArray(gap)) gap.push({ total: align16Min(vlen) + 16, vlen })
      preceding += 1
    }
  }
  const tailCount = randInt(rng, 1, 3)
  const tailGap: PaddingBlockSpec[] = []
  for (let index = 0; index < tailCount; index += 1) {
    const vlen = randInt(rng, 0, 64)
    tailGap.push({ total: align16Min(vlen) + randInt(rng, 0, 4) * 16, vlen })
  }
  return {
    semanticTotals: new Map(),
    gapsBefore,
    tailGap,
    returnRequestDecoyCount,
    includeSegment2: true,
  }
}

export interface TllvStreamOptions {
  layout?: StreamLayout
  returnRequestDecoyCount?: number
  extDeviceAuthBody?: Bytes
  sessionKeyR1Integrity?: Bytes
  sessionKeyR1?: Bytes
  r2?: Bytes
  playbackState?: number
  includeSegment2?: boolean
}

export function buildTllvStream(keyUri: string, adamId: number | bigint, movieId: bigint, now: number, rng: RandBytes, options: TllvStreamOptions = {}): Bytes {
  void adamId
  const useSegment2 = options.layout?.includeSegment2 ?? options.includeSegment2 ?? true
  const emittedTags = useSegment2 ? ALL_SEMANTIC_TAGS : SEGMENT1_TAGS
  const layout = options.layout ?? generateDefaultLayout(rng, emittedTags, options.returnRequestDecoyCount ?? 5)
  const decoyCount = layout.returnRequestDecoyCount
  const keyUriBytes = encodeUtf8(keyUri)
  const movieU64 = movieId & MAX_U64
  const nowU32 = ((now % 0x100000000) + 0x100000000) % 0x100000000
  const playbackState = options.playbackState ?? CONST_PLAYBACK_STATE_READY_TO_START

  const usedTags = new Set<bigint>(ALL_SEMANTIC_TAGS)
  const renderedGaps: Bytes[] = []
  const decoyTagsBeforeRr: bigint[] = []
  const returnRequestIndex = emittedTags.indexOf(TAG_RETURN_REQUEST)
  const rrPos = returnRequestIndex >= 0 ? returnRequestIndex : emittedTags.length

  for (let index = 0; index < emittedTags.length; index += 1) {
    const gap = index < layout.gapsBefore.length ? layout.gapsBefore[index] : []
    if (typeof gap === "number") {
      if (gap > 0) {
        const fill = layout.rawGapFillByte !== undefined ? new Uint8Array(gap).fill(layout.rawGapFillByte) : rng.randbytes(gap)
        renderedGaps.push(fill)
      } else {
        renderedGaps.push(new Uint8Array(0))
      }
    } else {
      const parts: Bytes[] = []
      for (const spec of gap) {
        const decoyTag = spec.tag ?? randDecoyTag(rng, usedTags)
        usedTags.add(decoyTag)
        if (index <= rrPos) decoyTagsBeforeRr.push(decoyTag)
        const decoyValue = spec.vlen > 0 ? rng.randbytes(spec.vlen) : new Uint8Array(0)
        parts.push(packTllv(decoyTag, decoyValue, spec.total, rng))
      }
      renderedGaps.push(concatBytes(...parts))
    }
  }

  const rrDecoys: bigint[] = []
  const pool = decoyTagsBeforeRr.slice()
  while (rrDecoys.length < decoyCount && pool.length > 0) {
    const pick = randInt(rng, 0, pool.length - 1)
    rrDecoys.push(pool.splice(pick, 1)[0])
  }
  while (rrDecoys.length < decoyCount) rrDecoys.push(randDecoyTag(rng, usedTags))

  const ext88Body = options.extDeviceAuthBody ?? rng.randbytes(80)
  if (ext88Body.length !== 80) throw new Error(`fairplay: extDeviceAuthBody must be 80 bytes, got ${ext88Body.length}`)
  const integrity = options.sessionKeyR1Integrity ?? rng.randbytes(16)
  if (integrity.length !== 16) throw new Error(`fairplay: sessionKeyR1Integrity must be 16 bytes, got ${integrity.length}`)
  const r1Value = options.sessionKeyR1 ?? rng.randbytes(112)
  if (r1Value.length !== 112) throw new Error(`fairplay: sessionKeyR1 must be 112 bytes, got ${r1Value.length}`)
  const r2Value = options.r2 ?? rng.randbytes(21)
  if (r2Value.length !== 21) throw new Error(`fairplay: r2 must be 21 bytes, got ${r2Value.length}`)

  const semanticValues = new Map<bigint, Bytes>()
  semanticValues.set(TAG_SECURITY_LEVEL_REPORT, CONST_SECURITY_LEVEL_REPORT)
  semanticValues.set(TAG_ANTI_REPLAY_SEED, rng.randbytes(16))
  semanticValues.set(TAG_ASSET_ID, keyUriBytes)
  semanticValues.set(TAG_TRANSACTION_ID, rng.randbytes(8))
  semanticValues.set(TAG_PROTOCOL_VERSION_USED, CONST_PROTOCOL_VERSION_USED)
  semanticValues.set(TAG_PROTOCOL_VERSIONS_SUPPORTED, CONST_PROTOCOL_VERSIONS_SUPPORTED)
  semanticValues.set(TAG_EXT_CLIENT_VERSION, CONST_EXT_CLIENT_VERSION)
  semanticValues.set(TAG_EXT_DEVICE_AUTH_BLOCK, concatBytes(CONST_EXT_DEVICE_AUTH_HEADER, ext88Body))
  semanticValues.set(TAG_RETURN_REQUEST, concatBytes(CONST_RETURN_REQUEST_FIXED_TAGS, ...rrDecoys.map(tag => u64(tag))))
  semanticValues.set(TAG_STREAMING_INDICATOR, rng.randbytes(8))
  semanticValues.set(TAG_EXT_BUILD_CAPABILITY, CONST_EXT_BUILD_CAPABILITY)
  semanticValues.set(TAG_MEDIA_PLAYBACK_STATE, concatBytes(be32(nowU32), be32(playbackState), u64(movieU64)))
  semanticValues.set(TAG_EXT_SESSION_NONCE, rng.randbytes(8))
  semanticValues.set(TAG_OFFLINE_SYNC, concatBytes(CONST_OFFLINE_SYNC_VERSION, rng.randbytes(36)))
  semanticValues.set(TAG_CLIENT_CAPABILITIES, CONST_CLIENT_CAPABILITIES)
  semanticValues.set(TAG_DEVICE_INFO, CONST_DEVICE_INFO)
  semanticValues.set(TAG_SESSION_KEY_R1_INTEGRITY, integrity)
  semanticValues.set(TAG_SESSION_KEY_R1, r1Value)
  semanticValues.set(TAG_R2, r2Value)

  const out: Bytes[] = []
  for (let index = 0; index < emittedTags.length; index += 1) {
    const tag = emittedTags[index]
    out.push(renderedGaps[index])
    const value = semanticValues.get(tag)
    if (value === undefined) throw new Error(`fairplay: missing semantic value for 0x${tag.toString(16)}`)
    let total = layout.semanticTotals.get(tag)
    if (total === undefined) {
      const extraBlocks = randInt(rng, 0, 10)
      total = align16Min(value.length) + extraBlocks * 16
    }
    out.push(packTllv(tag, value, total, rng))
  }

  const tail = layout.tailGap
  if (typeof tail === "number") {
    if (tail > 0) {
      out.push(layout.rawGapFillByte !== undefined ? new Uint8Array(tail).fill(layout.rawGapFillByte) : rng.randbytes(tail))
    }
  } else {
    for (const spec of tail) {
      const decoyTag = spec.tag ?? randDecoyTag(rng, usedTags)
      usedTags.add(decoyTag)
      const decoyValue = spec.vlen > 0 ? rng.randbytes(spec.vlen) : new Uint8Array(0)
      out.push(packTllv(decoyTag, decoyValue, spec.total, rng))
    }
  }

  const result = concatBytes(...out)
  if (layout.truncateToBytes !== undefined) return result.slice(0, layout.truncateToBytes)
  return result
}

export interface TllvBlock {
  index: number
  offset: number
  tag: bigint
  total: number
  vlen: number
  value: Bytes
}

export function parseTllvStream(data: Bytes): TllvBlock[] {
  const blocks: TllvBlock[] = []
  let offset = 0
  let index = 0
  while (offset < data.length) {
    if (offset + 16 > data.length) throw new Error(`fairplay: truncated TLLV header at offset ${offset}`)
    const tag = readU64(data, offset)
    const total = readU32(data, offset + 8)
    const vlen = readU32(data, offset + 12)
    if (total % 16 !== 0 || total < vlen || offset + 16 + total > data.length) {
      throw new Error(`fairplay: invalid TLLV at offset ${offset}`)
    }
    blocks.push({
      index,
      offset,
      tag,
      total,
      vlen,
      value: data.slice(offset + 16, offset + 16 + vlen),
    })
    offset += 16 + total
    index += 1
  }
  return blocks
}
