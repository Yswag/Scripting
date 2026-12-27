import type { AbortSignal } from "scripting"
import { throwIfAborted } from "../async"
import { asciiBytes, concatBytes, decodeUtf8, encodeUtf8, joinBytes, type Bytes } from "../encoding"
import { closeQuietly, copyRange, fileSize, readAt, removeIfPresent, toData } from "../files"
import type { Mp4Tags } from "../mp4"

const TEXT_FRAMES: Array<[keyof Mp4Tags, string]> = [
  ["title", "TIT2"],
  ["artist", "TPE1"],
  ["album", "TALB"],
  ["albumArtist", "TPE2"],
  ["composer", "TCOM"],
  ["copyright", "TCOP"],
  ["titleSort", "TSOT"],
  ["artistSort", "TSOP"],
  ["albumSort", "TSOA"],
  ["composerSort", "TSOC"],
  ["isrc", "TSRC"],
  ["releaseDate", "TDRC"],
]

interface Frame {
  id: string
  body: Bytes
}

function syncsafe(value: number): Bytes {
  if (value > 0x0fffffff) throw new Error("id3: tag is too large")
  return new Uint8Array([(value >> 21) & 0x7f, (value >> 14) & 0x7f, (value >> 7) & 0x7f, value & 0x7f])
}

function unsyncsafe(bytes: Bytes, at: number): number {
  return (bytes[at] << 21) | (bytes[at + 1] << 14) | (bytes[at + 2] << 7) | bytes[at + 3]
}

function textFrame(id: string, value: string): Frame {
  return { id, body: concatBytes(new Uint8Array([3]), encodeUtf8(value)) }
}

function pictureFrame(cover: NonNullable<Mp4Tags["cover"]>): Frame {
  const mime = cover.format === "png" ? "image/png" : "image/jpeg"
  return { id: "APIC", body: concatBytes(new Uint8Array([3]), asciiBytes(mime), new Uint8Array([0, 3, 0]), cover.data) }
}

function framesFor(tags: Mp4Tags): Frame[] {
  const record = tags as unknown as Record<string, unknown>
  const frames: Frame[] = []
  for (const [field, id] of TEXT_FRAMES) {
    const value = record[field]
    if (typeof value === "string" && value !== "") frames.push(textFrame(id, value))
  }
  if (tags.trackNumber !== undefined) frames.push(textFrame("TRCK", tags.trackTotal !== undefined ? `${tags.trackNumber}/${tags.trackTotal}` : String(tags.trackNumber)))
  if (tags.discNumber !== undefined) frames.push(textFrame("TPOS", tags.discTotal !== undefined ? `${tags.discNumber}/${tags.discTotal}` : String(tags.discNumber)))
  const genres = (tags.genres ?? []).filter(genre => genre !== "")
  if (genres.length > 0) frames.push(textFrame("TCON", genres.join("; ")))
  if (tags.cover !== undefined) frames.push(pictureFrame(tags.cover))
  return frames
}

interface ExistingTag {
  size: number
  frames: Frame[]
}

function readExisting(file: FileEntity, total: number): ExistingTag {
  if (total < 10) return { size: 0, frames: [] }
  const header = readAt(file, 0, 10)
  if (header[0] !== 0x49 || header[1] !== 0x44 || header[2] !== 0x33) return { size: 0, frames: [] }
  const version = header[3]
  const flags = header[5]
  const bodySize = unsyncsafe(header, 6)
  const size = 10 + bodySize + ((flags & 0x10) !== 0 ? 10 : 0)
  if (size > total) throw new Error("id3: existing tag exceeds the file")
  if ((version !== 3 && version !== 4) || (flags & 0xc0) !== 0) return { size, frames: [] }
  const body = readAt(file, 10, bodySize)
  const frames: Frame[] = []
  let at = 0
  while (at + 10 <= body.length) {
    const id = String.fromCharCode(body[at], body[at + 1], body[at + 2], body[at + 3])
    if (!/^[A-Z0-9]{4}$/.test(id)) break
    const length = version === 4
      ? unsyncsafe(body, at + 4)
      : ((body[at + 4] << 24) | (body[at + 5] << 16) | (body[at + 6] << 8) | body[at + 7]) >>> 0
    const frameFlags = (body[at + 8] << 8) | body[at + 9]
    if (at + 10 + length > body.length) break
    if (frameFlags === 0) frames.push({ id, body: body.slice(at + 10, at + 10 + length) })
    at += 10 + length
  }
  return { size, frames }
}

function decodeUtf16(bytes: Bytes, assumeBigEndian: boolean): string {
  const marked = bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
  const bigEndian = marked ? bytes[0] === 0xfe : assumeBigEndian
  let text = ""
  for (let at = marked ? 2 : 0; at + 1 < bytes.length; at += 2) {
    text += String.fromCharCode(bigEndian ? (bytes[at] << 8) | bytes[at + 1] : (bytes[at + 1] << 8) | bytes[at])
  }
  return text
}

function decodeText(body: Bytes): string {
  const payload = body.slice(1)
  const text = body[0] === 3 ? decodeUtf8(payload)
    : body[0] === 0 ? Array.from(payload, byte => String.fromCharCode(byte)).join("")
    : decodeUtf16(payload, body[0] === 2)
  return text.replace(/\u0000+$/, "")
}

function decodePair(body: Bytes): [number | undefined, number | undefined] {
  const match = /^(\d+)(?:\/(\d+))?/.exec(decodeText(body))
  return [Number(match?.[1]) || undefined, Number(match?.[2]) || undefined]
}

function decodePicture(body: Bytes): Mp4Tags["cover"] {
  const mimeEnd = body.indexOf(0, 1)
  if (mimeEnd === -1) return undefined
  const wide = body[0] === 1 || body[0] === 2
  let at = mimeEnd + 2
  while (at < body.length && (body[at] !== 0 || (wide && body[at + 1] !== 0))) at += wide ? 2 : 1
  const data = body.slice(at + (wide ? 2 : 1))
  if (data.length === 0) return undefined
  return { format: data[0] === 0x89 ? "png" : "jpeg", data }
}

export function readMp3Tags(path: string, options: { cover?: boolean } = {}): Mp4Tags {
  let file: FileEntity | null = null
  try {
    file = FileEntity.openForReading(path)
    const tags: Mp4Tags = {}
    for (const { id, body } of readExisting(file, fileSize(path)).frames) {
      const field = TEXT_FRAMES.find(([, frame]) => frame === id)?.[0]
      if (field !== undefined) Object.assign(tags, { [field]: decodeText(body) })
      else if (id === "TRCK") [tags.trackNumber, tags.trackTotal] = decodePair(body)
      else if (id === "TPOS") [tags.discNumber, tags.discTotal] = decodePair(body)
      else if (id === "TCON") tags.genres = decodeText(body).split("; ")
      else if (id === "APIC" && options.cover === true) tags.cover = decodePicture(body)
    }
    return tags
  } finally {
    closeQuietly(file)
  }
}

function encodeTag(frames: Frame[]): Bytes {
  const encoded = frames.map(frame => concatBytes(asciiBytes(frame.id), syncsafe(frame.body.length), new Uint8Array(2), frame.body))
  const body = joinBytes(encoded)
  return concatBytes(asciiBytes("ID3"), new Uint8Array([4, 0, 0]), syncsafe(body.length), body)
}

export function retagMp3File(path: string, tags: Mp4Tags, signal?: AbortSignal): void {
  const temporary = `${path}.amrip-tag`
  let source: FileEntity | null = null
  let target: FileEntity | null = null
  try {
    source = FileEntity.openForReading(path)
    const total = fileSize(path)
    const existing = readExisting(source, total)
    const fresh = framesFor(tags)
    const replaced = new Set(fresh.map(frame => frame.id))
    const kept = existing.frames.filter(frame => !replaced.has(frame.id))
    removeIfPresent(temporary)
    target = FileEntity.openNewForWriting(temporary)
    target.write(toData(encodeTag([...kept, ...fresh])))
    throwIfAborted(signal)
    copyRange(source, target, existing.size, total - existing.size, signal)
    closeQuietly(source)
    source = null
    closeQuietly(target)
    target = null
    removeIfPresent(path)
    FileManager.renameSync(temporary, path)
  } catch (error) {
    closeQuietly(source)
    closeQuietly(target)
    removeIfPresent(temporary)
    throw error
  }
}
