import { asciiBytes, be16, be32, be64, concatBytes, decodeUtf8, encodeUtf8, type Bytes } from "./bytes"
import { asciiAt, readBoxes, u16At, u32At } from "./boxes"

export interface Mp4Cover {
  format: "jpeg" | "png"
  data: Bytes
}

export interface Mp4Tags {
  title?: string
  artist?: string
  album?: string
  albumArtist?: string
  titleSort?: string
  artistSort?: string
  albumSort?: string
  composer?: string
  composerSort?: string
  copyright?: string
  comment?: string
  releaseDate?: string
  lyrics?: string
  xid?: string
  titleId?: number
  artistId?: number
  albumId?: number
  composerId?: number
  genreId?: number
  storefront?: number
  mediaType?: number
  rating?: number
  compilation?: boolean
  gapless?: boolean
  trackNumber?: number
  trackTotal?: number
  discNumber?: number
  discTotal?: number
  genres?: string[]
  isrc?: string
  spotifyUrl?: string
  cover?: Mp4Cover
}

const TEXT_ATOMS: Array<[keyof Mp4Tags, string]> = [
  ["title", "\u00a9nam"],
  ["artist", "\u00a9ART"],
  ["album", "\u00a9alb"],
  ["composer", "\u00a9wrt"],
  ["comment", "\u00a9cmt"],
  ["releaseDate", "\u00a9day"],
  ["lyrics", "\u00a9lyr"],
  ["albumArtist", "aART"],
  ["titleSort", "sonm"],
  ["artistSort", "soar"],
  ["albumSort", "soal"],
  ["composerSort", "soco"],
  ["copyright", "cprt"],
  ["xid", "xid "],
]

const NUMBER_ATOMS: Array<[keyof Mp4Tags, string, number]> = [
  ["titleId", "cnID", 4],
  ["artistId", "atID", 4],
  ["albumId", "plID", 8],
  ["composerId", "cmID", 4],
  ["genreId", "geID", 4],
  ["storefront", "sfID", 4],
]

const BYTE_ATOMS: Array<[keyof Mp4Tags, string]> = [
  ["mediaType", "stik"],
  ["rating", "rtng"],
]

const FLAG_ATOMS: Array<[keyof Mp4Tags, string]> = [
  ["compilation", "cpil"],
  ["gapless", "pgap"],
]

const FREEFORM_PREFIX = "----:com.apple.iTunes:"

const FREEFORM_ATOMS: Array<[keyof Mp4Tags, string]> = [
  ["isrc", "ISRC"],
  ["spotifyUrl", "SPOTIFY_URL"],
]

function fourcc(text: string): Bytes {
  const out = new Uint8Array(4)
  for (let index = 0; index < 4; index += 1) out[index] = text.charCodeAt(index) & 0xff
  return out
}

function box(kind: string | Bytes, body: Bytes): Bytes {
  const name = typeof kind === "string" ? asciiBytes(kind) : kind
  return concatBytes(be32(body.length + 8), name, body)
}

function dataBox(type: number, payload: Bytes): Bytes {
  return box("data", concatBytes(be32(type), be32(0), payload))
}

function pair(field: string, value: number | undefined, total: number | undefined): [number, number] {
  const numberValue = value ?? 0
  const totalValue = total ?? 0
  if (!Number.isInteger(numberValue) || !Number.isInteger(totalValue) || numberValue < 0 || totalValue < 0 || numberValue > 0xffff || totalValue > 0xffff) {
    throw new Error(`mp4 tags: ${field} numbers exceed the 16-bit limit`)
  }
  return [numberValue, totalValue]
}

type IlstItem = [string, Bytes]

function freeformItem(namespace: string, name: string, value: string): Bytes {
  return box("----", concatBytes(
    box("mean", concatBytes(be32(0), asciiBytes(namespace))),
    box("name", concatBytes(be32(0), asciiBytes(name))),
    dataBox(1, encodeUtf8(value)),
  ))
}

function ilstItems(tags: Mp4Tags): IlstItem[] {
  const record = tags as unknown as Record<string, unknown>
  const items: IlstItem[] = []
  const push = (key: string, item: Bytes): void => {
    items.push([key, item])
  }
  for (const [field, atom] of TEXT_ATOMS) {
    const value = record[field]
    if (typeof value === "string" && value !== "") push(atom, box(fourcc(atom), dataBox(1, encodeUtf8(value))))
  }
  for (const [field, atom, minimumBytes] of NUMBER_ATOMS) {
    const value = record[field]
    if (typeof value !== "number") continue
    if (!Number.isInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
      throw new Error(`mp4 tags: ${String(field)} must be a non-negative integer`)
    }
    const size = minimumBytes === 4 && value > 0x7fffffff ? 8 : minimumBytes
    push(atom, box(fourcc(atom), dataBox(21, be64(value).slice(8 - size))))
  }
  for (const [field, atom] of BYTE_ATOMS) {
    const value = record[field]
    if (typeof value !== "number") continue
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new Error(`mp4 tags: ${String(field)} exceeds the one-byte limit`)
    }
    push(atom, box(fourcc(atom), dataBox(21, new Uint8Array([value]))))
  }
  for (const [field, atom] of FLAG_ATOMS) {
    const value = record[field]
    if (typeof value === "boolean") push(atom, box(fourcc(atom), dataBox(21, new Uint8Array([value ? 1 : 0]))))
  }
  if (tags.trackNumber !== undefined || tags.trackTotal !== undefined) {
    const [number, total] = pair("track", tags.trackNumber, tags.trackTotal)
    push("trkn", box(fourcc("trkn"), dataBox(0, concatBytes(be16(0), be16(number), be16(total), be16(0)))))
  }
  if (tags.discNumber !== undefined || tags.discTotal !== undefined) {
    const [number, total] = pair("disc", tags.discNumber, tags.discTotal)
    push("disk", box(fourcc("disk"), dataBox(0, concatBytes(be16(0), be16(number), be16(total)))))
  }
  const genres = (tags.genres ?? []).filter(genre => genre !== "")
  if (genres.length > 0) {
    push("\u00a9gen", box(fourcc("\u00a9gen"), concatBytes(...genres.map(genre => dataBox(1, encodeUtf8(genre))))))
  }
  for (const [field, name] of FREEFORM_ATOMS) {
    const value = record[field]
    if (typeof value === "string" && value !== "") push(FREEFORM_PREFIX + name, freeformItem("com.apple.iTunes", name, value))
  }
  if (tags.cover !== undefined) {
    push("covr", box("covr", dataBox(tags.cover.format === "png" ? 14 : 13, tags.cover.data)))
  }
  return items
}

const GENRE_ATOMS = new Set(["\u00a9gen", "gnre"])

function existingItemKey(input: Bytes, item: { kind: string; data: number; end: number }): string {
  if (item.kind !== "----") return GENRE_ATOMS.has(item.kind) ? "\u00a9gen" : item.kind
  const parts: string[] = []
  for (const child of readBoxes(input, item.data, item.end)) {
    if (child.kind === "mean" || child.kind === "name") parts.push(asciiAt(input, child.data + 4, child.end - child.data - 4) ?? "")
  }
  return `----:${parts.join(":")}`
}

function existingIlst(input: Bytes, udta: { data: number; end: number }): IlstItem[] {
  for (const meta of readBoxes(input, udta.data, udta.end)) {
    if (meta.kind !== "meta") continue
    for (const child of readBoxes(input, meta.data + 4, meta.end)) {
      if (child.kind !== "ilst") continue
      return readBoxes(input, child.data, child.end).map(item => [existingItemKey(input, item), input.slice(item.start, item.end)])
    }
  }
  return []
}

function integerOf(payload: Bytes): number | undefined {
  if (payload.length === 0 || payload.length > 8) return undefined
  let value = 0
  for (const byte of payload) value = value * 256 + byte
  return value
}

function pairOf(payload: Bytes): [number | undefined, number | undefined] {
  if (payload.length < 6) return [undefined, undefined]
  return [u16At(payload, 2) || undefined, u16At(payload, 4) || undefined]
}

export function decodeItem(input: Bytes): Mp4Tags {
  const item = readBoxes(input, 0, input.length)[0]
  const values = readBoxes(input, item.data, item.end)
    .filter(child => child.kind === "data" && child.end - child.data >= 8)
    .map(child => ({ type: u32At(input, child.data), payload: input.slice(child.data + 8, child.end) }))
  if (values.length === 0 || item.kind === "gnre") return {}
  const { type, payload } = values[0]
  const key = existingItemKey(input, item)
  const field = (table: Array<[keyof Mp4Tags, string, ...number[]]>): keyof Mp4Tags | undefined => table.find(([, atom]) => atom === key)?.[0]
  const textField = field(TEXT_ATOMS)
  if (textField !== undefined) return { [textField]: decodeUtf8(payload) }
  const numberField = field(NUMBER_ATOMS) ?? field(BYTE_ATOMS)
  if (numberField !== undefined) return { [numberField]: integerOf(payload) }
  const flagField = field(FLAG_ATOMS)
  if (flagField !== undefined) return { [flagField]: integerOf(payload) === 1 }
  for (const [freeformField, name] of FREEFORM_ATOMS) {
    if (key !== FREEFORM_PREFIX + name) continue
    const result: Mp4Tags = {}
    ;(result as unknown as Record<string, unknown>)[freeformField] = decodeUtf8(payload)
    return result
  }
  switch (key) {
    case "trkn": {
      const [trackNumber, trackTotal] = pairOf(payload)
      return { trackNumber, trackTotal }
    }
    case "disk": {
      const [discNumber, discTotal] = pairOf(payload)
      return { discNumber, discTotal }
    }
    case "\u00a9gen": return { genres: values.map(value => decodeUtf8(value.payload)) }
    case "covr": return { cover: { format: type === 14 ? "png" : "jpeg", data: payload } }
    default: return {}
  }
}

function buildMeta(items: IlstItem[]): Bytes {
  const hdlr = box("hdlr", concatBytes(be32(0), be32(0), asciiBytes("mdir"), asciiBytes("appl"), new Uint8Array(8), new Uint8Array(2)))
  return box("meta", concatBytes(be32(0), hdlr, box("ilst", concatBytes(...items.map(([, item]) => item)))))
}

export interface ApplyTagsOptions {
  merge?: boolean
}

export function applyTags(input: Bytes, tags: Mp4Tags, options: ApplyTagsOptions = {}): Bytes {
  const top = readBoxes(input, 0, input.length)
  if (top.length !== 1 || top[0].kind !== "moov") throw new Error("mp4 tags: expected a single moov box")
  const moov = top[0]
  const fresh = ilstItems(tags)
  let merged = fresh
  if (options.merge === true) {
    const replaced = new Set(fresh.map(([key]) => key))
    const kept: IlstItem[] = []
    for (const child of readBoxes(input, moov.data, moov.end)) {
      if (child.kind === "udta") kept.push(...existingIlst(input, child).filter(([key]) => !replaced.has(key)))
    }
    merged = [...kept, ...fresh]
  }
  const meta = buildMeta(merged)
  const children: Bytes[] = []
  let hasUdta = false
  for (const child of readBoxes(input, moov.data, moov.end)) {
    if (child.kind !== "udta") {
      children.push(input.slice(child.start, child.end))
      continue
    }
    hasUdta = true
    const udtaChildren: Bytes[] = []
    for (const inner of readBoxes(input, child.data, child.end)) {
      if (inner.kind !== "meta") udtaChildren.push(input.slice(inner.start, inner.end))
    }
    udtaChildren.push(meta)
    children.push(box("udta", concatBytes(...udtaChildren)))
  }
  if (!hasUdta) children.push(box("udta", meta))
  return box("moov", concatBytes(...children))
}
