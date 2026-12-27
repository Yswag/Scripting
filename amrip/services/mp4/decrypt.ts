import { aes128EcbEncrypt } from "../crypto"
import { bytesEqual, type Bytes } from "../encoding"
import type { CbcsPlan } from "./part-processor"
import {
  MP4_MALFORMED, MP4_UNSUPPORTED, asciiAt, boxKind, childBox, findChildBox, readBoxes, u16At, u32At, u64At, writeAscii,
  type Mp4Box,
} from "./boxes"

export const ENHANCED_HLS_PREFETCH_KEY = new Uint8Array([
  0x32, 0xb8, 0xad, 0xe1, 0x76, 0x9e, 0x26, 0xb1, 0xff, 0xb8, 0x98, 0x63, 0x52, 0x79, 0x3f, 0xc6,
])

class CtrKeystream {
  private readonly key: Bytes
  private readonly counter: Uint8Array
  private block: Bytes = new Uint8Array(0)
  private blockOffset = 0

  constructor(key: Bytes, iv: Bytes) {
    this.key = key
    this.counter = iv.slice()
  }

  private nextBlock(): Bytes {
    const encrypted = aes128EcbEncrypt(this.key, this.counter)
    for (let index = this.counter.length - 1; index >= 0; index -= 1) {
      this.counter[index] = (this.counter[index] + 1) & 0xff
      if (this.counter[index] !== 0) break
    }
    return encrypted
  }

  apply(data: Uint8Array, offset: number, length: number): void {
    for (let index = 0; index < length; index += 1) {
      if (this.blockOffset >= this.block.length) {
        this.block = this.nextBlock()
        this.blockOffset = 0
      }
      data[offset + index] ^= this.block[this.blockOffset]
      this.blockOffset += 1
    }
  }
}

type EncryptionScheme = "cenc" | "cbcs"

interface SampleEncryption {
  scheme: EncryptionScheme
  ivSize: number
  constantIv: Bytes | null
  cryptBlocks: number
  skipBlocks: number
}

interface EncryptionConfig {
  trackId: number
  auxiliaryTrackIds: number[]
  defaultDescription: number
  defaultSize: number
  descriptions: SampleEncryption[]
  enhancedSongPrefetch: boolean
}

export interface Mp4DecryptorOptions {
  key: Bytes | null
  kid?: Bytes | null
  enhancedHlsSong?: boolean
  assetSongCbcs?: boolean
  musicVideoCbcs?: boolean
}

export class Mp4Decryptor {
  private readonly key: Bytes
  private readonly expectedKid: Bytes | null
  private readonly enhancedHlsSong: boolean
  private readonly assetSongCbcs: boolean
  private readonly musicVideoCbcs: boolean
  private config: EncryptionConfig | null = null
  private inputOffset = 0

  private constructor(key: Bytes, expectedKid: Bytes | null, options: Mp4DecryptorOptions) {
    if (key.length !== 16) throw new Error("mp4: AES key must contain exactly 16 bytes")
    if (expectedKid !== null && expectedKid.length !== 16) throw new Error("mp4: key ID must contain exactly 16 bytes")
    this.key = key
    this.expectedKid = expectedKid
    this.enhancedHlsSong = options.enhancedHlsSong === true
    this.assetSongCbcs = options.assetSongCbcs === true
    this.musicVideoCbcs = options.musicVideoCbcs === true
  }

  static create(options: Mp4DecryptorOptions): Mp4Decryptor | null {
    const key = options.key
    const kid = options.kid ?? null
    if (key === null) {
      if (kid !== null) throw new Error("mp4: a key ID requires a decryption key")
      return null
    }
    return new Mp4Decryptor(key, kid, options)
  }

  private parseInit(buf: Uint8Array, moov: Mp4Box): void {
    if (this.config !== null) throw new Error(MP4_UNSUPPORTED)
    let selected: EncryptionConfig | null = null
    const auxiliaryTrackIds: number[] = []
    for (const trak of readBoxes(buf, moov.data, moov.end)) {
      if (trak.kind !== "trak") continue
      const mdia = childBox(buf, trak, "mdia", 0)
      const hdlr = childBox(buf, mdia, "hdlr", 0)
      const handler = asciiAt(buf, hdlr.data + 8, 4)
      const caption = handler === "clcp" || handler === "text" || handler === "sbtl" || handler === "subt"
      if (!caption && handler !== "soun" && handler !== "vide") continue
      const tkhd = childBox(buf, trak, "tkhd", 0)
      const version = buf[tkhd.data]
      let trackId: number
      if (version === 0) trackId = u32At(buf, tkhd.data + 12)
      else if (version === 1) trackId = u32At(buf, tkhd.data + 20)
      else throw new Error(MP4_UNSUPPORTED)
      if (caption) {
        if (trackId === 0 || auxiliaryTrackIds.includes(trackId)) throw new Error(MP4_MALFORMED)
        auxiliaryTrackIds.push(trackId)
        continue
      }
      const minf = childBox(buf, mdia, "minf", 0)
      const stbl = childBox(buf, minf, "stbl", 0)
      const stsd = childBox(buf, stbl, "stsd", 0)
      const count = u32At(buf, stsd.data + 4)
      if (count === 0 || count > 16) throw new Error(MP4_UNSUPPORTED)
      const entries = readBoxes(buf, stsd.data + 8, stsd.end)
      if (entries.length !== count) throw new Error(MP4_MALFORMED)
      const video = handler === "vide"
      const descriptions: SampleEncryption[] = []
      let firstKid: Bytes | null = null
      for (const entry of entries) {
        if ((video && entry.kind !== "encv") || (!video && entry.kind !== "enca")) throw new Error(MP4_UNSUPPORTED)
        const sinf = childBox(buf, entry, "sinf", video ? 78 : 28)
        const schm = childBox(buf, sinf, "schm", 0)
        const schemeText = asciiAt(buf, schm.data + 4, 4)
        if (schemeText !== "cenc" && schemeText !== "cbcs") throw new Error("mp4: only CENC/AES-CTR and CBCS/AES-CBC are supported")
        const scheme: EncryptionScheme = schemeText
        const frma = childBox(buf, sinf, "frma", 0)
        const format = asciiAt(buf, frma.data, 4)
        if (format === null) throw new Error(MP4_MALFORMED)
        const supported = video
          ? ["avc1", "avc3", "hvc1", "hev1", "av01", "mp4v"].includes(format)
          : ["mp4a", "alac", "ac-3", "ec-3"].includes(format)
        if (!supported) throw new Error(MP4_UNSUPPORTED)
        const schi = childBox(buf, sinf, "schi", 0)
        const tenc = childBox(buf, schi, "tenc", 0)
        const tencVersion = buf[tenc.data]
        if (tencVersion > 1) throw new Error(MP4_UNSUPPORTED)
        const pattern = tencVersion === 1 ? buf[tenc.data + 5] : 0
        const cryptBlocks = pattern >> 4
        const skipBlocks = pattern & 0x0f
        if (scheme === "cenc" && pattern !== 0) throw new Error(MP4_UNSUPPORTED)
        if (scheme === "cbcs" && cryptBlocks === 0 && skipBlocks !== 0) throw new Error(MP4_UNSUPPORTED)
        if (buf[tenc.data + 6] !== 1) throw new Error(MP4_UNSUPPORTED)
        const ivSize = buf[tenc.data + 7]
        if (ivSize !== 0 && ivSize !== 8 && ivSize !== 16) throw new Error(MP4_UNSUPPORTED)
        if (scheme === "cenc" && ivSize === 0) throw new Error(MP4_UNSUPPORTED)
        if (scheme === "cbcs" && ivSize !== 0 && ivSize !== 16) throw new Error(MP4_UNSUPPORTED)
        let constantIv: Bytes | null = null
        if (ivSize === 0) {
          const size = buf[tenc.data + 24]
          if (size !== 16) throw new Error(MP4_UNSUPPORTED)
          const start = tenc.data + 25
          if (start + size > buf.length) throw new Error(MP4_MALFORMED)
          constantIv = buf.slice(start, start + size)
        }
        const kid = buf.slice(tenc.data + 8, tenc.data + 24)
        if (kid.length !== 16) throw new Error(MP4_MALFORMED)
        if (firstKid !== null && !bytesEqual(firstKid, kid)) throw new Error("mp4: multiple content key IDs require a multi-key decryptor")
        firstKid = kid
        descriptions.push({ scheme, ivSize, constantIv, cryptBlocks, skipBlocks })
        writeAscii(buf, entry.start + 4, format)
        writeAscii(buf, sinf.start + 4, "free")
      }
      const allCbcs = descriptions.length > 0 && descriptions.every(description => description.scheme === "cbcs")
      const enhancedSongPrefetch = this.enhancedHlsSong && !video && descriptions.length === 2 && allCbcs
      const assetSongCbcs = this.assetSongCbcs && !video && allCbcs
      const musicVideoCbcs = this.musicVideoCbcs && firstKid !== null && isZero(firstKid) && allCbcs
      if (!enhancedSongPrefetch && !assetSongCbcs && !musicVideoCbcs && this.expectedKid !== null && (firstKid === null || !bytesEqual(this.expectedKid, firstKid))) {
        throw new Error("mp4: decryption key ID does not match the encrypted media")
      }
      let defaultSize = 0
      let defaultDescription = 1
      const mvex = findChildBox(buf, moov, "mvex", 0)
      if (mvex !== null) {
        for (const trex of readBoxes(buf, mvex.data, mvex.end)) {
          if (trex.kind !== "trex") continue
          if (u32At(buf, trex.data + 4) === trackId) {
            defaultDescription = u32At(buf, trex.data + 8)
            defaultSize = u32At(buf, trex.data + 16)
          }
        }
      }
      if (defaultDescription === 0 || defaultDescription > descriptions.length) throw new Error(MP4_UNSUPPORTED)
      if (selected !== null) throw new Error(MP4_UNSUPPORTED)
      selected = { trackId, auxiliaryTrackIds: [], defaultDescription, defaultSize, descriptions, enhancedSongPrefetch }
    }
    if (selected === null) throw new Error("mp4: expected an encrypted audio or video MP4 track")
    if (auxiliaryTrackIds.includes(selected.trackId)) throw new Error(MP4_MALFORMED)
    selected.auxiliaryTrackIds = auxiliaryTrackIds
    this.config = selected
  }

  private decryptFragment(buf: Uint8Array, moof: Mp4Box, mdat: Mp4Box, plans: CbcsPlan[]): void {
    if (this.config === null) throw new Error("mp4: encrypted MP4 requires an initialization section")
    const config = this.config
    let handled = false
    let sawAuxiliary = false
    for (const traf of readBoxes(buf, moof.data, moof.end)) {
      if (traf.kind !== "traf") continue
      const tfhd = childBox(buf, traf, "tfhd", 0)
      const tfhdFlags = u32At(buf, tfhd.data) & 0x00ffffff
      const track = u32At(buf, tfhd.data + 4)
      if (track !== config.trackId) {
        if (config.auxiliaryTrackIds.includes(track)) {
          sawAuxiliary = true
          continue
        }
        throw new Error("mp4: unexpected non-caption track in encrypted media fragment")
      }
      if (handled) throw new Error(MP4_UNSUPPORTED)
      handled = true
      let pos = tfhd.data + 8
      let base: number
      if ((tfhdFlags & 1) !== 0) {
        const absolute = u64At(buf, pos)
        pos += 8
        if (absolute < this.inputOffset) throw new Error(MP4_UNSUPPORTED)
        base = absolute - this.inputOffset
      } else {
        base = moof.start
      }
      let descriptionIndex = config.defaultDescription
      if ((tfhdFlags & 0x02) !== 0) {
        descriptionIndex = u32At(buf, pos)
        pos += 4
      }
      if (descriptionIndex === 0 || descriptionIndex > config.descriptions.length) throw new Error(MP4_UNSUPPORTED)
      const desc = config.descriptions[descriptionIndex - 1]
      const key = config.enhancedSongPrefetch && descriptionIndex === 1 ? ENHANCED_HLS_PREFETCH_KEY : this.key
      if ((tfhdFlags & 0x08) !== 0) pos += 4
      const sampleDefault = (tfhdFlags & 0x10) !== 0 ? u32At(buf, pos) : config.defaultSize

      const samples: Array<[number, number]> = []
      let seenTrun = false
      let runEnd: number | null = null
      let senc: Mp4Box | null = null
      for (const atom of readBoxes(buf, traf.data, traf.end)) {
        if (atom.kind === "sbgp" || atom.kind === "sgpd") {
          if (asciiAt(buf, atom.data + 4, 4) === "seig") throw new Error("mp4: sample-group encryption overrides are not supported")
        } else if (atom.kind === "trun") {
          seenTrun = true
          const trunFlags = u32At(buf, atom.data) & 0x00ffffff
          const count = u32At(buf, atom.data + 4)
          if (count > 100000 || samples.length > 100000 - count) throw new Error(MP4_UNSUPPORTED)
          let at = atom.data + 8
          let runPosition: number
          if ((trunFlags & 1) !== 0) {
            const relative = u32At(buf, at) | 0
            const abs = base + relative
            if (abs < 0) throw new Error(MP4_MALFORMED)
            at += 4
            runPosition = abs
          } else {
            runPosition = runEnd ?? mdat.data
          }
          if ((trunFlags & 0x04) !== 0) at += 4
          for (let index = 0; index < count; index += 1) {
            if ((trunFlags & 0x100) !== 0) at += 4
            let size = sampleDefault
            if ((trunFlags & 0x200) !== 0) {
              size = u32At(buf, at)
              at += 4
            }
            if ((trunFlags & 0x400) !== 0) at += 4
            if ((trunFlags & 0x800) !== 0) at += 4
            if (size === 0 || at > atom.end) throw new Error(MP4_MALFORMED)
            samples.push([runPosition, size])
            runPosition += size
          }
          runEnd = runPosition
          if (at > atom.end) throw new Error(MP4_MALFORMED)
        } else if (atom.kind === "senc") {
          senc = atom
        }
      }
      if (!seenTrun) throw new Error(MP4_UNSUPPORTED)
      if (senc === null) throw new Error("mp4: encrypted fragment has no sample encryption metadata")
      const sencFlags = u32At(buf, senc.data) & 0x00ffffff
      if ((sencFlags & ~2) !== 0) throw new Error(MP4_UNSUPPORTED)
      const sencCount = u32At(buf, senc.data + 4)
      if (sencCount !== samples.length) throw new Error(MP4_MALFORMED)
      let sencPos = senc.data + 8
      const plan: CbcsPlan = { key, regions: [] }
      for (const [samplePos, size] of samples) {
        const fullIv = desc.constantIv !== null ? desc.constantIv.slice() : new Uint8Array(16)
        if (desc.ivSize > 0) {
          if (sencPos + desc.ivSize > buf.length) throw new Error(MP4_MALFORMED)
          fullIv.set(buf.subarray(sencPos, sencPos + desc.ivSize), 0)
          sencPos += desc.ivSize
        }
        const subsamples: Array<[number, number]> = []
        if ((sencFlags & 2) !== 0) {
          const subCount = u16At(buf, sencPos)
          sencPos += 2
          for (let index = 0; index < subCount; index += 1) {
            const clear = u16At(buf, sencPos)
            const encrypted = u32At(buf, sencPos + 2)
            sencPos += 6
            subsamples.push([clear, encrypted])
          }
        }
        const end = samplePos + size
        if (samplePos < mdat.data || end > mdat.end) throw new Error(MP4_MALFORMED)
        if (subsamples.length === 0) subsamples.push([0, size])
        if (desc.scheme === "cbcs" && desc.cryptBlocks === 0 && desc.skipBlocks === 0 && subsamples.length > 1) {
          let cursor = 0
          const positions: Array<[number, number]> = []
          for (const [clear, encrypted] of subsamples) {
            cursor += clear
            if (cursor + encrypted > size) throw new Error(MP4_MALFORMED)
            positions.push([cursor, encrypted])
            cursor += encrypted
          }
          plan.regions.push({ segments: positions.map(([start, length]) => [samplePos + start, length]), iv: fullIv, cryptBlocks: 0, skipBlocks: 0 })
          continue
        }
        let cursor = 0
        const ctr = desc.scheme === "cenc" ? new CtrKeystream(key, fullIv) : null
        for (const [clear, encrypted] of subsamples) {
          cursor += clear
          const next = cursor + encrypted
          if (next > size) throw new Error(MP4_MALFORMED)
          if (ctr !== null) {
            ctr.apply(buf, samplePos + cursor, encrypted)
          } else {
            plan.regions.push({ segments: [[samplePos + cursor, encrypted]], iv: fullIv, cryptBlocks: desc.cryptBlocks, skipBlocks: desc.skipBlocks })
          }
          cursor = next
        }
      }
      if (sencPos !== senc.end) throw new Error(MP4_MALFORMED)
      plans.push(plan)
      for (const atom of readBoxes(buf, traf.data, traf.end)) {
        if (atom.kind === "senc" || atom.kind === "saiz" || atom.kind === "saio") writeAscii(buf, atom.start + 4, "free")
      }
    }
    if (!handled && !sawAuxiliary) throw new Error(MP4_UNSUPPORTED)
  }

  planPart(bytes: Uint8Array): CbcsPlan[] {
    const plans: CbcsPlan[] = []
    const top = readBoxes(bytes, 0, bytes.length)
    let pending: Mp4Box | null = null
    let fragments = 0
    let sawInit = false
    for (const atom of top) {
      if (atom.kind === "moov") {
        this.parseInit(bytes, atom)
        sawInit = true
      } else if (atom.kind === "moof") {
        if (pending !== null) throw new Error(MP4_UNSUPPORTED)
        pending = atom
      } else if (atom.kind === "mdat") {
        if (pending === null) throw new Error(MP4_UNSUPPORTED)
        const moof = pending
        pending = null
        this.decryptFragment(bytes, moof, atom, plans)
        fragments += 1
      }
    }
    if (pending !== null) throw new Error(MP4_UNSUPPORTED)
    if (this.config === null) throw new Error("mp4: encrypted MP4 requires an initialization section")
    if (fragments === 0 && !sawInit) throw new Error(MP4_UNSUPPORTED)
    this.inputOffset += bytes.length
    return plans
  }
}

function isZero(bytes: Bytes): boolean {
  for (const byte of bytes) if (byte !== 0) return false
  return true
}
