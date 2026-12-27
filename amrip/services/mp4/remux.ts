import { asciiBytes, be32, be64, bytesEqual, joinBytes, type Bytes } from "../encoding"
import { ALAC_MAX_PACKET, parseAlacConfig, type AlacConfig } from "./alac"
import { MP4_MALFORMED, MP4_UNSUPPORTED, asciiAt, findChildBox, readBoxes, u32At, u64At, type Mp4Box } from "./boxes"

interface TrackInfo {
  trackId: number
  mediaScale: number
  movieScale: number
  defaultDesc: number
  defaultDuration: number
  defaultSize: number
  entries: number
  stsd: Bytes
  descriptionMap: number[]
  alacConfigs: Array<AlacConfig | null>
}

interface Sample {
  size: number
  duration: number
  description: number
}

export interface PartSample {
  start: number
  end: number
  alac: AlacConfig | null
}

interface FragmentState {
  firstDecode: number | null
  decoded: number
  streamOffset: number
}

function boxed(name: string, body: Bytes): Bytes {
  const length = body.length + 8
  if (length > 0xffffffff) throw new Error(MP4_UNSUPPORTED)
  return joinBytes([be32(length), asciiBytes(name), body])
}

function fullBox(name: string, versionFlags: number, payload: Bytes): Bytes {
  return boxed(name, joinBytes([be32(versionFlags), payload]))
}

function table(name: string, payload: Bytes): Bytes {
  return fullBox(name, 0, payload)
}

function fileType(majorBrand: string): Bytes {
  let compatible: string
  if (majorBrand === "M4A ") compatible = "M4A mp42isom"
  else if (majorBrand === "M4V ") compatible = "M4V mp42isom"
  else if (majorBrand === "mp42") compatible = "mp42isom"
  else throw new Error(MP4_UNSUPPORTED)
  return boxed("ftyp", joinBytes([asciiBytes(majorBrand), be32(0), asciiBytes(compatible)]))
}

function setDuration(input: Bytes, atom: Mp4Box, field: number, value: number): Bytes {
  const body = input.slice(atom.data, atom.end)
  const version = body[0]
  let position: number
  let width: number
  if (version === 0) {
    position = field
    width = 4
  } else if (version === 1) {
    position = field + 8
    width = 8
  } else {
    throw new Error(MP4_UNSUPPORTED)
  }
  const encoded = width === 4 ? be32(value) : be64(value)
  if (width === 4 && value > 0xffffffff) throw new Error(MP4_UNSUPPORTED)
  if (position + width > body.length) throw new Error(MP4_MALFORMED)
  body.set(encoded, position)
  if (atom.kind === "tkhd") {
    if (body.length < 4) throw new Error(MP4_MALFORMED)
    body[3] |= 0x07
  }
  return boxed(atom.kind, body)
}

function normalizeStsd(input: Bytes, stsd: Mp4Box): { stsd: Bytes; mapping: number[] } {
  const entries = readBoxes(input, stsd.data + 8, stsd.end)
  if (entries.length !== u32At(input, stsd.data + 4) || entries.length === 0 || entries.length > 16) {
    throw new Error(MP4_MALFORMED)
  }
  const unique: Bytes[] = []
  const mapping: number[] = []
  for (const entry of entries) {
    const body = input.subarray(entry.data, entry.end)
    let header: number | null = null
    if (entry.kind === "mp4a" || entry.kind === "alac" || entry.kind === "ac-3" || entry.kind === "ec-3") {
      if (body.length < 10) throw new Error(MP4_MALFORMED)
      if (body[8] === 0 && body[9] === 0) header = 28
    } else if (["avc1", "avc3", "hvc1", "hev1", "dvh1", "dvhe", "av01", "mp4v"].includes(entry.kind)) {
      header = 78
    }
    let cleaned: Bytes
    if (header !== null) {
      if (body.length < header) throw new Error(MP4_MALFORMED)
      const parts: Bytes[] = [body.slice(0, header)]
      for (const child of readBoxes(input, entry.data + header, entry.end)) {
        if (child.kind !== "free") parts.push(input.slice(child.start, child.end))
      }
      cleaned = boxed(entry.kind, joinBytes(parts))
    } else {
      cleaned = input.slice(entry.start, entry.end)
    }
    let index = unique.findIndex(item => bytesEqual(item, cleaned))
    if (index < 0) {
      unique.push(cleaned)
      index = unique.length - 1
    }
    mapping.push(index + 1)
  }
  const body = joinBytes([input.slice(stsd.data, stsd.data + 4), be32(unique.length), ...unique])
  return { stsd: boxed("stsd", body), mapping }
}

function alacConfigOf(input: Bytes, entry: Mp4Box): AlacConfig | null {
  if (entry.kind !== "alac") return null
  if (entry.data + 10 > input.length) return null
  if (input[entry.data + 8] !== 0 || input[entry.data + 9] !== 0) return null
  let children: Mp4Box[]
  try {
    children = readBoxes(input, entry.data + 28, entry.end)
  } catch {
    return null
  }
  if (children.some(atom => atom.kind === "sinf")) return null
  const configs: Mp4Box[] = []
  for (const child of children) {
    if (child.kind === "alac") {
      configs.push(child)
    } else if (child.kind === "wave") {
      let nested: Mp4Box[]
      try {
        nested = readBoxes(input, child.data, child.end)
      } catch {
        return null
      }
      if (nested.some(atom => atom.kind === "sinf")) return null
      for (const atom of nested) if (atom.kind === "alac") configs.push(atom)
    }
  }
  if (configs.length !== 1) return null
  return parseAlacConfig(input.slice(configs[0].data, configs[0].end))
}

function requiredChild(input: Bytes, parent: Mp4Box, kind: string): Mp4Box {
  const found = findChildBox(input, parent, kind, 0)
  if (found === null) throw new Error(MP4_UNSUPPORTED)
  return found
}

function trackInfo(input: Bytes, moov: Mp4Box): TrackInfo {
  const traks = readBoxes(input, moov.data, moov.end).filter(atom => atom.kind === "trak")
  if (traks.length !== 1) throw new Error(MP4_UNSUPPORTED)
  const trak = traks[0]
  const tkhd = requiredChild(input, trak, "tkhd")
  const tkhdVersion = input[tkhd.data]
  let trackId: number
  if (tkhdVersion === 0) trackId = u32At(input, tkhd.data + 12)
  else if (tkhdVersion === 1) trackId = u32At(input, tkhd.data + 20)
  else throw new Error(MP4_UNSUPPORTED)
  const mdia = requiredChild(input, trak, "mdia")
  const hdlr = requiredChild(input, mdia, "hdlr")
  if (asciiAt(input, hdlr.data + 8, 4) !== "soun") throw new Error(MP4_UNSUPPORTED)
  const mdhd = requiredChild(input, mdia, "mdhd")
  const mediaScale = u32At(input, mdhd.data + (input[mdhd.data] === 1 ? 20 : 12))
  const mvhd = requiredChild(input, moov, "mvhd")
  const movieScale = u32At(input, mvhd.data + (input[mvhd.data] === 1 ? 20 : 12))
  if (movieScale === 0 || mediaScale === 0) throw new Error(MP4_MALFORMED)
  const stbl = requiredChild(input, requiredChild(input, mdia, "minf"), "stbl")
  const stsd = requiredChild(input, stbl, "stsd")
  const entries = u32At(input, stsd.data + 4)
  if (entries === 0 || entries > 16) throw new Error(MP4_UNSUPPORTED)
  const descriptions = readBoxes(input, stsd.data + 8, stsd.end)
  if (descriptions.length !== entries || descriptions.some(desc => !["mp4a", "alac", "ac-3", "ec-3"].includes(desc.kind))) {
    throw new Error(MP4_UNSUPPORTED)
  }
  const trex = requiredChild(input, requiredChild(input, moov, "mvex"), "trex")
  if (u32At(input, trex.data + 4) !== trackId) throw new Error(MP4_UNSUPPORTED)
  const defaultDesc = u32At(input, trex.data + 8)
  if (defaultDesc === 0 || defaultDesc > entries) throw new Error(MP4_UNSUPPORTED)
  const normalized = normalizeStsd(input, stsd)
  return {
    trackId,
    mediaScale,
    movieScale,
    defaultDesc,
    defaultDuration: u32At(input, trex.data + 12),
    defaultSize: u32At(input, trex.data + 16),
    entries,
    stsd: normalized.stsd,
    descriptionMap: normalized.mapping,
    alacConfigs: descriptions.map(entry => alacConfigOf(input, entry)),
  }
}

function parseFragment(input: Bytes, moof: Mp4Box, mdat: Mp4Box, info: TrackInfo, state: FragmentState, samples: Sample[], ranges: PartSample[]): void {
  const trafs = readBoxes(input, moof.data, moof.end).filter(atom => atom.kind === "traf")
  if (trafs.length !== 1) throw new Error(MP4_UNSUPPORTED)
  const traf = trafs[0]
  const tfhd = requiredChild(input, traf, "tfhd")
  const flags = u32At(input, tfhd.data) & 0xffffff
  if (u32At(input, tfhd.data + 4) !== info.trackId) throw new Error(MP4_UNSUPPORTED)
  let position = tfhd.data + 8
  let base: number
  if ((flags & 1) !== 0) {
    base = u64At(input, position) - state.streamOffset
    position += 8
  } else {
    base = moof.start
  }
  let description = info.defaultDesc
  if ((flags & 2) !== 0) {
    description = u32At(input, position)
    position += 4
  }
  if (description === 0 || description > info.entries) throw new Error(MP4_UNSUPPORTED)
  let duration = info.defaultDuration
  if ((flags & 8) !== 0) {
    duration = u32At(input, position)
    position += 4
  }
  let size = info.defaultSize
  if ((flags & 16) !== 0) {
    size = u32At(input, position)
    position += 4
  }
  if ((flags & 32) !== 0) position += 4
  if (position > tfhd.end) throw new Error(MP4_MALFORMED)
  const tfdt = findChildBox(input, traf, "tfdt", 0)
  if (tfdt !== null) {
    const decode = input[tfdt.data] === 1 ? u64At(input, tfdt.data + 4) : u32At(input, tfdt.data + 4)
    if (state.firstDecode === null) state.firstDecode = decode
    if (decode !== state.firstDecode + state.decoded) throw new Error(MP4_UNSUPPORTED)
  }
  const runs = readBoxes(input, traf.data, traf.end).filter(atom => atom.kind === "trun")
  if (runs.length === 0) throw new Error(MP4_UNSUPPORTED)
  let previousEnd: number | null = null
  for (const trun of runs) {
    const runFlags = u32At(input, trun.data)
    const runFlagBits = runFlags & 0xffffff
    if ((runFlags >>> 24) > 1) throw new Error(MP4_UNSUPPORTED)
    const count = u32At(input, trun.data + 4)
    if (count === 0 || count > 1000000) throw new Error(MP4_UNSUPPORTED)
    let at = trun.data + 8
    let offset: number | null = null
    if ((runFlagBits & 1) !== 0) {
      offset = u32At(input, at) | 0
      at += 4
    }
    if ((runFlagBits & 4) !== 0) at += 4
    const runStart: number = offset === null ? (previousEnd ?? mdat.data) : base + offset
    if (runStart < 0) throw new Error(MP4_MALFORMED)
    let cursor: number = runStart
    for (let index = 0; index < count; index += 1) {
      let sampleDuration = duration
      if ((runFlagBits & 0x100) !== 0) {
        sampleDuration = u32At(input, at)
        at += 4
      }
      let sampleSize = size
      if ((runFlagBits & 0x200) !== 0) {
        sampleSize = u32At(input, at)
        at += 4
      }
      if ((runFlagBits & 0x400) !== 0) at += 4
      if ((runFlagBits & 0x800) !== 0) {
        const composition = u32At(input, at)
        at += 4
        if (composition !== 0) throw new Error(MP4_UNSUPPORTED)
      }
      if (sampleDuration === 0 || sampleSize === 0 || at > trun.end) throw new Error(MP4_UNSUPPORTED)
      const end = cursor + sampleSize
      if (cursor < mdat.data || end > mdat.end) throw new Error(MP4_MALFORMED)
      samples.push({ size: sampleSize, duration: sampleDuration, description: info.descriptionMap[description - 1] })
      ranges.push({ start: cursor, end, alac: info.alacConfigs[description - 1] })
      state.decoded += sampleDuration
      if (state.decoded > Number.MAX_SAFE_INTEGER) throw new Error(MP4_UNSUPPORTED)
      cursor = end
    }
    if (at !== trun.end) throw new Error(MP4_UNSUPPORTED)
    previousEnd = cursor
  }
}

function chunkOffsetsBox(offsets: number[]): Bytes {
  const fits32 = offsets.every(offset => offset <= 0xffffffff)
  const payload = joinBytes([be32(offsets.length), ...offsets.map(offset => (fits32 ? be32(offset) : be64(offset)))])
  return table(fits32 ? "stco" : "co64", payload)
}

function mdatHeader(payloadSize: number): Bytes {
  const small = payloadSize + 8
  if (small <= 0xffffffff) return joinBytes([be32(small), asciiBytes("mdat")])
  return joinBytes([be32(1), asciiBytes("mdat"), be64(payloadSize + 16)])
}

function sampleTables(samples: Sample[], offsets: number[]): Bytes[] {
  const groups: Array<[number, number]> = []
  for (const sample of samples) {
    const last = groups[groups.length - 1]
    if (last !== undefined && last[1] === sample.duration && last[0] < 0xffffffff) {
      last[0] += 1
      continue
    }
    groups.push([1, sample.duration])
  }
  const stts = joinBytes([be32(groups.length), ...groups.map(([count, duration]) => joinBytes([be32(count), be32(duration)]))])
  const changes: Array<[number, number]> = []
  for (let index = 0; index < samples.length; index += 1) {
    if (index === 0 || samples[index - 1].description !== samples[index].description) {
      changes.push([index + 1, samples[index].description])
    }
  }
  const stsc = joinBytes([be32(changes.length), ...changes.map(([index, description]) => joinBytes([be32(index), be32(1), be32(description)]))])
  const stsz = joinBytes([be32(0), be32(samples.length), ...samples.map(sample => be32(sample.size))])
  return [table("stts", stts), table("stsc", stsc), table("stsz", stsz), chunkOffsetsBox(offsets)]
}

function movieDuration(info: TrackInfo, samples: Sample[]): { media: number; movie: number } {
  let media = 0
  for (const sample of samples) {
    media += sample.duration
    if (media > Number.MAX_SAFE_INTEGER) throw new Error(MP4_UNSUPPORTED)
  }
  const movie = Math.floor(media * info.movieScale / info.mediaScale)
  if (movie > Number.MAX_SAFE_INTEGER) throw new Error(MP4_UNSUPPORTED)
  return { media, movie }
}

function rebuild(input: Bytes, atom: Mp4Box, info: TrackInfo, samples: Sample[], offsets: number[], durations: { media: number; movie: number }): Bytes {
  if (atom.kind === "mvhd") return setDuration(input, atom, 16, durations.movie)
  if (atom.kind === "tkhd") return setDuration(input, atom, 20, durations.movie)
  if (atom.kind === "mdhd") return setDuration(input, atom, 16, durations.media)
  if (atom.kind === "elst") {
    const body = input.slice(atom.data, atom.end)
    if (u32At(body, 4) !== 1) throw new Error(MP4_UNSUPPORTED)
    const version = body[0]
    let width: number
    if (version === 0) width = 4
    else if (version === 1) width = 8
    else throw new Error(MP4_UNSUPPORTED)
    const encoded = width === 4 ? be32(durations.movie) : be64(durations.movie)
    if (width === 4 && durations.movie > 0xffffffff) throw new Error(MP4_UNSUPPORTED)
    if (8 + width > body.length) throw new Error(MP4_MALFORMED)
    body.set(encoded, 8)
    return boxed("elst", body)
  }
  if (atom.kind === "stbl") {
    const parts: Bytes[] = []
    let hasStsd = false
    for (const child of readBoxes(input, atom.data, atom.end)) {
      if (child.kind === "stsd") {
        hasStsd = true
        parts.push(info.stsd)
      } else if (["stts", "stsc", "stsz", "stco", "co64", "ctts", "stss", "sgpd", "sbgp"].includes(child.kind)) {
        continue
      } else {
        parts.push(input.slice(child.start, child.end))
      }
    }
    if (!hasStsd) throw new Error(MP4_UNSUPPORTED)
    for (const entry of sampleTables(samples, offsets)) parts.push(entry)
    return boxed("stbl", joinBytes(parts))
  }
  if (["moov", "trak", "mdia", "minf", "edts"].includes(atom.kind)) {
    const parts: Bytes[] = []
    for (const child of readBoxes(input, atom.data, atom.end)) {
      if (atom.kind === "moov" && child.kind === "mvex") continue
      parts.push(rebuild(input, child, info, samples, offsets, durations))
    }
    return boxed(atom.kind, joinBytes(parts))
  }
  return input.slice(atom.start, atom.end)
}

export interface M4aLayout {
  header: Bytes
  payloadSize: number
}

export function alacRepairable(range: PartSample): boolean {
  return range.alac !== null && range.end - range.start <= ALAC_MAX_PACKET
}

export class FragmentIndex {
  private init: Bytes | null = null
  private moov: Mp4Box | null = null
  private info: TrackInfo | null = null
  private readonly samples: Sample[] = []
  private readonly state: FragmentState = { firstDecode: null, decoded: 0, streamOffset: 0 }

  addPart(part: Bytes): PartSample[] {
    const ranges: PartSample[] = []
    let pending: Mp4Box | null = null
    for (const atom of readBoxes(part, 0, part.length)) {
      if (atom.kind === "moov") {
        if (this.info !== null) throw new Error(MP4_UNSUPPORTED)
        const init = part.slice(atom.start, atom.end)
        const moov = readBoxes(init, 0, init.length)[0]
        this.info = trackInfo(init, moov)
        this.init = init
        this.moov = moov
      } else if (atom.kind === "moof") {
        if (pending !== null) throw new Error(MP4_UNSUPPORTED)
        pending = atom
      } else if (atom.kind === "mdat") {
        if (pending === null || this.info === null) throw new Error(MP4_UNSUPPORTED)
        parseFragment(part, pending, atom, this.info, this.state, this.samples, ranges)
        pending = null
      }
    }
    if (pending !== null) throw new Error(MP4_UNSUPPORTED)
    this.state.streamOffset += part.length
    return ranges
  }

  build(finishMoov: (moov: Bytes) => Bytes): M4aLayout {
    const { init, moov, info, samples } = this
    if (init === null || moov === null || info === null) throw new Error(MP4_UNSUPPORTED)
    if (samples.length === 0 || samples.length > 0xffffffff) throw new Error(MP4_UNSUPPORTED)
    const ftyp = fileType("M4A ")
    let payloadSize = 0
    for (const sample of samples) payloadSize += sample.size
    const mdat = mdatHeader(payloadSize)
    const durations = movieDuration(info, samples)
    let offsets: number[] = samples.map(() => 0)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const dummy = finishMoov(rebuild(init, moov, info, samples, offsets, durations))
      let cursor = ftyp.length + dummy.length + mdat.length
      const next: number[] = []
      for (const sample of samples) {
        next.push(cursor)
        cursor += sample.size
      }
      const rebuilt = finishMoov(rebuild(init, moov, info, samples, next, durations))
      if (rebuilt.length === dummy.length) return { header: joinBytes([ftyp, rebuilt, mdat]), payloadSize }
      offsets = next
    }
    throw new Error(MP4_UNSUPPORTED)
  }
}

