export interface HlsByteRange {
  length: number
  offset: number | null
}

export interface HlsKey {
  method: string
  uri: string | null
  keyFormat: string | null
  keyFormatVersions: string | null
}

export interface HlsInitSection {
  url: string
  byteRange?: HlsByteRange
  key: HlsKey | null
}

export interface HlsSegment {
  url: string
  duration: number
  byteRange?: HlsByteRange
  key: HlsKey | null
  init: HlsInitSection | null
  discontinuity: boolean
  gap: boolean
}

export interface HlsMediaPlaylist {
  url: string
  isEndList: boolean
  targetDuration: number
  segments: HlsSegment[]
  keys: HlsKey[]
}

export interface HlsVariant {
  url: string
  bandwidth: number
  averageBandwidth: number | null
  audioGroup: string | null
  codecs: string[]
}

export interface HlsRendition {
  type: string
  groupId: string
  name: string
  url: string | null
  channels: string | null
  sampleRate: number | null
  bitDepth: number | null
}

export interface HlsMasterPlaylist {
  url: string
  variants: HlsVariant[]
  renditions: HlsRendition[]
}

const ATTRIBUTE_PATTERN = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g

export function parseAttributes(text: string): Map<string, string> {
  const out = new Map<string, string>()
  ATTRIBUTE_PATTERN.lastIndex = 0
  let match = ATTRIBUTE_PATTERN.exec(text)
  while (match !== null) {
    let value = match[2]
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    out.set(match[1], value)
    match = ATTRIBUTE_PATTERN.exec(text)
  }
  return out
}

function resolveUrl(value: string, base: string): string {
  return new URL(value, base).href
}

function parseByteRange(text: string): HlsByteRange {
  const parts = text.split("@")
  if (parts.length > 2) throw new Error("hls: invalid byte range")
  const length = Number(parts[0])
  const offset = parts.length === 2 ? Number(parts[1]) : null
  if (!Number.isInteger(length) || length <= 0) throw new Error("hls: invalid byte range length")
  if (offset !== null && (!Number.isInteger(offset) || offset < 0)) throw new Error("hls: invalid byte range offset")
  return { length, offset }
}

function parseKey(line: string): HlsKey {
  const attrs = parseAttributes(line.slice("#EXT-X-KEY:".length))
  return {
    method: attrs.get("METHOD") ?? "",
    uri: attrs.get("URI") ?? null,
    keyFormat: attrs.get("KEYFORMAT") ?? null,
    keyFormatVersions: attrs.get("KEYFORMATVERSIONS") ?? null,
  }
}

export function parseMediaPlaylist(text: string, url: string): HlsMediaPlaylist {
  let isEndList = false
  let targetDuration = 0
  let init: HlsInitSection | null = null
  const segments: HlsSegment[] = []
  const keys: HlsKey[] = []
  let currentKey: HlsKey | null = null
  let pendingDuration = 0
  let pendingRange: HlsByteRange | undefined
  let pendingDiscontinuity = false
  let pendingGap = false
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim()
    if (line === "") continue
    if (line.startsWith("#EXT-X-KEY:")) {
      currentKey = parseKey(line)
      keys.push(currentKey)
    } else if (line.startsWith("#EXT-X-MAP:")) {
      const attrs = parseAttributes(line.slice("#EXT-X-MAP:".length))
      const uri = attrs.get("URI")
      if (uri === undefined || uri === "") throw new Error("hls: EXT-X-MAP without URI")
      const rangeText = attrs.get("BYTERANGE")
      init = {
        url: resolveUrl(uri, url),
        byteRange: rangeText !== undefined ? parseByteRange(rangeText) : undefined,
        key: currentKey,
      }
    } else if (line.startsWith("#EXTINF:")) {
      pendingDuration = Number(line.slice("#EXTINF:".length).split(",")[0])
    } else if (line.startsWith("#EXT-X-BYTERANGE:")) {
      pendingRange = parseByteRange(line.slice("#EXT-X-BYTERANGE:".length))
    } else if (line === "#EXT-X-ENDLIST") {
      isEndList = true
    } else if (line.startsWith("#EXT-X-TARGETDURATION:")) {
      targetDuration = Number(line.slice("#EXT-X-TARGETDURATION:".length))
    } else if (line === "#EXT-X-DISCONTINUITY") {
      pendingDiscontinuity = true
    } else if (line === "#EXT-X-GAP") {
      pendingGap = true
    } else if (line.startsWith("#")) {
      continue
    } else {
      segments.push({
        url: resolveUrl(line, url),
        duration: pendingDuration,
        byteRange: pendingRange,
        key: currentKey,
        init,
        discontinuity: pendingDiscontinuity,
        gap: pendingGap,
      })
      pendingDuration = 0
      pendingRange = undefined
      pendingDiscontinuity = false
      pendingGap = false
    }
  }
  return { url, isEndList, targetDuration, segments, keys }
}

export function parseMasterPlaylist(text: string, url: string): HlsMasterPlaylist {
  const variants: HlsVariant[] = []
  const renditions: HlsRendition[] = []
  let pending: Map<string, string> | null = null
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim()
    if (line === "") continue
    if (line.startsWith("#EXT-X-MEDIA:")) {
      const attrs = parseAttributes(line.slice("#EXT-X-MEDIA:".length))
      const uri = attrs.get("URI")
      const sampleRate = attrs.get("SAMPLE-RATE")
      const bitDepth = attrs.get("BIT-DEPTH")
      renditions.push({
        type: attrs.get("TYPE") ?? "",
        groupId: attrs.get("GROUP-ID") ?? "",
        name: attrs.get("NAME") ?? "",
        url: uri !== undefined && uri !== "" ? resolveUrl(uri, url) : null,
        channels: attrs.get("CHANNELS") ?? null,
        sampleRate: sampleRate !== undefined ? Number(sampleRate) : null,
        bitDepth: bitDepth !== undefined ? Number(bitDepth) : null,
      })
    } else if (line.startsWith("#EXT-X-STREAM-INF:")) {
      pending = parseAttributes(line.slice("#EXT-X-STREAM-INF:".length))
    } else if (!line.startsWith("#")) {
      if (pending === null) continue
      const average = pending.get("AVERAGE-BANDWIDTH")
      variants.push({
        url: resolveUrl(line, url),
        bandwidth: Number(pending.get("BANDWIDTH") ?? 0),
        averageBandwidth: average !== undefined ? Number(average) : null,
        audioGroup: pending.get("AUDIO") ?? null,
        codecs: (pending.get("CODECS") ?? "").split(",").map(codec => codec.trim()).filter(codec => codec !== ""),
      })
      pending = null
    }
  }
  return { url, variants, renditions }
}

export interface LosslessQuality {
  sampleRate: number
  bitDepth: number
}

export function parseAlacAudioGroup(audioGroup: string | null): LosslessQuality | null {
  if (audioGroup === null) return null
  const match = /^audio-alac-(?:stereo-)?(\d+(?:\.\d+)?)-(16|20|24|32)$/i.exec(audioGroup)
  if (match === null) return null
  const token = Number(match[1])
  const sampleRate = token < 1000 ? Math.round((token === 44 ? 44.1 : token) * 1000) : token
  if (sampleRate < 8000 || sampleRate > 384000) return null
  return { sampleRate, bitDepth: Number(match[2]) }
}

export function selectLosslessVariant(master: HlsMasterPlaylist): HlsVariant | null {
  let best: HlsVariant | null = null
  let bestRank: [number, number, number] = [-1, -1, -1]
  for (const variant of master.variants) {
    const quality = parseAlacAudioGroup(variant.audioGroup)
    if (quality === null) continue
    const rank: [number, number, number] = [quality.sampleRate, quality.bitDepth, variant.bandwidth]
    if (rank[0] > bestRank[0] || (rank[0] === bestRank[0] && (rank[1] > bestRank[1] || (rank[1] === bestRank[1] && rank[2] > bestRank[2])))) {
      best = variant
      bestRank = rank
    }
  }
  return best
}

export function selectAtmosVariant(master: HlsMasterPlaylist): HlsVariant | null {
  let best: HlsVariant | null = null
  for (const variant of master.variants) {
    if (variant.audioGroup === null || !/^audio-atmos-/i.test(variant.audioGroup)) continue
    if (best === null || variant.bandwidth > best.bandwidth) best = variant
  }
  return best
}

export type AudioQuality = "lossless" | "atmos" | "high" | "low"

const QUALITY_GROUPS: { [quality in Exclude<AudioQuality, "lossless" | "atmos">]: string[] } = {
  high: ["audio-stereo-256", "audio-stereo-128"],
  low: ["audio-stereo-128", "audio-stereo-256"],
}

export function selectAudioVariant(master: HlsMasterPlaylist, quality: AudioQuality): HlsVariant | null {
  if (quality === "lossless") return selectLosslessVariant(master)
  if (quality === "atmos") return selectAtmosVariant(master)
  for (const group of QUALITY_GROUPS[quality]) {
    const exact = master.variants.find(variant => variant.audioGroup === group)
    if (exact !== undefined) return exact
  }
  let best: HlsVariant | null = null
  for (const variant of master.variants) {
    if (!variant.codecs.includes("mp4a.40.2")) continue
    const group = variant.audioGroup ?? ""
    if (group.includes("binaural") || group.includes("downmix")) continue
    if (best === null || variant.bandwidth > best.bandwidth) best = variant
  }
  return best
}

export interface HlsPart {
  url: string
  start?: number
  end?: number
}

function resolveRange(range: HlsByteRange | undefined, previousEnd: number | null, isInit: boolean): { start: number; end: number; nextEnd: number } | null {
  if (range === undefined) return null
  const offset = range.offset ?? (isInit ? 0 : previousEnd)
  if (offset === null) throw new Error("hls: invalid byte range")
  const end = offset + range.length - 1
  if (end >= Number.MAX_SAFE_INTEGER) throw new Error("hls: invalid byte range")
  return { start: offset, end, nextEnd: end + 1 }
}

export function playlistParts(playlist: HlsMediaPlaylist): HlsPart[] {
  if (!playlist.isEndList) throw new Error("hls: only completed media playlists are supported")
  if (playlist.segments.length === 0) throw new Error("hls: media playlist contains no segments")
  for (const key of playlist.keys) {
    if (key.method === "AES-128") throw new Error("hls: AES-128 transport decryption is not supported")
  }
  const parts: HlsPart[] = []
  let currentMap: string | null = null
  let previousUri: string | null = null
  let previousEnd: number | null = null
  for (let index = 0; index < playlist.segments.length; index += 1) {
    const segment = playlist.segments[index]
    if (segment.discontinuity) throw new Error("hls: discontinuities are not supported")
    if (segment.gap) throw new Error("hls: gap segments are not supported")
    if (segment.init !== null) {
      const range = resolveRange(segment.init.byteRange, null, true)
      const key = segment.init.url + (range === null ? "" : `#${range.start}-${range.end}`)
      if (key !== currentMap) {
        parts.push(range === null ? { url: segment.init.url } : { url: segment.init.url, start: range.start, end: range.end })
        currentMap = key
      }
    }
    const range = resolveRange(segment.byteRange, previousUri === segment.url ? previousEnd : null, false)
    previousUri = segment.url
    previousEnd = range === null ? null : range.nextEnd
    parts.push(range === null ? { url: segment.url } : { url: segment.url, start: range.start, end: range.end })
  }
  return parts
}
