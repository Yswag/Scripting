import { encodeUtf8 } from "../encoding"
import type { Mp4Tags } from "../mp4"

export const DEFAULT_OUTPUT_ROOT = `${FileManager.documentsDirectory}/amrip`

export interface PathTemplates {
  albumFolder: string
  compilationFolder: string
  noAlbumFolder: string
  playlistFolder: string
  singleDiscFile: string
  multiDiscFile: string
  noAlbumFile: string
  playlistFile: string
}

export const DEFAULT_TEMPLATES: PathTemplates = {
  albumFolder: "{album_artist}/{album}",
  compilationFolder: "Compilations/{album}",
  noAlbumFolder: "{artist}/Unknown Album",
  playlistFolder: "Playlists/{playlist_artist}",
  singleDiscFile: "{track:02d} {title}",
  multiDiscFile: "{disc}-{track:02d} {title}",
  noAlbumFile: "{title}",
  playlistFile: "{playlist_title}",
}

export interface PlaylistInfo {
  title?: string
  artist?: string
  playlistId?: string
  track?: number
}

export interface PathFormatterOptions {
  templates?: Partial<PathTemplates>
  truncate?: number
}

type FieldValue = string | number | ReleaseDate | undefined

interface Field {
  value: FieldValue
  fallback: string
}

const INVALID = /[<>:"/\\|?*\x00-\x1f\x7f]/g
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

class ReleaseDate {
  readonly raw: string

  constructor(raw: string) {
    this.raw = raw
  }

  format(spec: string): string {
    if (!spec.startsWith("%")) return formatString(this.raw, spec)
    let value = this.raw
    if (/^\d{4}$/.test(value)) value += "-01-01"
    else if (/^\d{4}-\d{2}$/.test(value)) value += "-01"
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(value)
    if (match === null) throw new Error("invalid date")
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
    if (month < 1 || month > 12 || day < 1 || day > (month === 2 && !leap ? 28 : MONTH_DAYS[month - 1])) throw new Error("invalid date")
    const hour = Number(match[4] ?? 0)
    const minute = Number(match[5] ?? 0)
    const second = Number(match[6] ?? 0)
    if (hour > 23 || minute > 59 || second > 59) throw new Error("invalid date")
    const pad = (number: number, width: number): string => String(number).padStart(width, "0")
    const codes: Record<string, string> = {
      Y: pad(year, 4), y: pad(year % 100, 2), m: pad(month, 2), d: pad(day, 2),
      H: pad(hour, 2), M: pad(minute, 2), S: pad(second, 2), "%": "%",
    }
    return spec.replace(/%(.)/g, (_all: string, code: string) => {
      const replacement = codes[code]
      if (replacement === undefined) throw new Error("unsupported date format")
      return replacement
    })
  }
}

function formatString(value: string, spec: string): string {
  if (spec === "") return value
  const precision = /^\.(\d+)$/.exec(spec)
  if (precision !== null) return Array.from(value).slice(0, Number(precision[1])).join("")
  throw new Error("unsupported string format")
}

function formatNumber(value: number, spec: string): string {
  if (spec === "") return String(value)
  const match = /^(0?)(\d*)d$/.exec(spec)
  if (match === null) throw new Error("unsupported number format")
  const width = match[2] === "" ? 0 : Number(match[2])
  const text = String(Math.abs(Math.trunc(value)))
  const sign = value < 0 ? "-" : ""
  return match[1] === "0" ? sign + text.padStart(width - sign.length, "0") : (sign + text).padStart(width, " ")
}

function formatField(field: Field, spec: string): string {
  const { value, fallback } = field
  if (value === undefined || value === "") return fallback
  try {
    if (value instanceof ReleaseDate) return value.format(spec)
    if (typeof value === "number") return formatNumber(value, spec)
    return formatString(value, spec)
  } catch {
    return fallback
  }
}

function render(template: string, fields: Record<string, Field>): string {
  let out = ""
  let index = 0
  while (index < template.length) {
    const char = template[index]
    if (char === "{" && template[index + 1] === "{") {
      out += "{"
      index += 2
      continue
    }
    if (char === "}" && template[index + 1] === "}") {
      out += "}"
      index += 2
      continue
    }
    if (char === "}") throw new Error("paths: unmatched '}' in template")
    if (char !== "{") {
      out += char
      index += 1
      continue
    }
    const close = template.indexOf("}", index + 1)
    if (close === -1) throw new Error("paths: unmatched '{' in template")
    const body = template.slice(index + 1, close)
    if (body.includes("{")) throw new Error("paths: nested template field")
    const colon = body.indexOf(":")
    const name = colon === -1 ? body : body.slice(0, colon)
    const spec = colon === -1 ? "" : body.slice(colon + 1)
    if (name.includes("!")) throw new Error("paths: template conversions are not supported")
    const field = fields[name]
    if (field === undefined) throw new Error(`paths: unsupported template field ${name}`)
    out += formatField(field, spec)
    index = close + 1
  }
  return out
}

function utf8Length(text: string): number {
  return encodeUtf8(text).length
}

export function sanitizeComponent(value: string, directory: boolean, extension = "", truncate?: number): string {
  let cleaned = value.replace(INVALID, "_").trim()
  if (cleaned.startsWith(".")) cleaned = "_" + cleaned.slice(1)
  if (!directory && (cleaned === "." || cleaned === "..")) cleaned = cleaned.replace(/\./g, "_")
  if (cleaned.endsWith(".")) cleaned = cleaned.slice(0, -1) + "_"
  if (cleaned === "") cleaned = "_"
  const limit = Math.min(truncate ?? 255, 255) - utf8Length(extension)
  if (limit < 1) throw new Error("paths: file extension is too long")
  if (utf8Length(cleaned) > limit) {
    const chars = Array.from(cleaned)
    while (chars.length > 0 && utf8Length(chars.join("")) > limit) chars.pop()
    cleaned = chars.join("")
  }
  if (cleaned === "" || cleaned === "." || cleaned === "..") cleaned = "_"
  if (cleaned.startsWith(".")) cleaned = "_" + cleaned.slice(1)
  return cleaned + extension
}

function fieldsOf(tags: Mp4Tags, playlist: PlaylistInfo | null): Record<string, Field> {
  const f = (value: FieldValue, fallback: string): Field => ({ value, fallback })
  return {
    album: f(tags.album, "Unknown Album"),
    album_artist: f(tags.albumArtist, "Unknown Artist"),
    album_id: f(tags.albumId, "Unknown Album ID"),
    artist: f(tags.artist, "Unknown Artist"),
    artist_id: f(tags.artistId, "Unknown Artist ID"),
    composer: f(tags.composer, "Unknown Composer"),
    composer_id: f(tags.composerId, "Unknown Composer ID"),
    date: f(tags.releaseDate ? new ReleaseDate(tags.releaseDate) : undefined, "Unknown Date"),
    disc: f(tags.discNumber, ""),
    disc_total: f(tags.discTotal, ""),
    media_type: f(tags.mediaType, "Unknown Media Type"),
    playlist_artist: f(playlist?.artist, "Unknown Playlist Artist"),
    playlist_id: f(playlist?.playlistId, "Unknown Playlist ID"),
    playlist_title: f(playlist?.title, "Unknown Playlist Title"),
    playlist_track: f(playlist?.track, ""),
    title: f(tags.title, "Unknown Title"),
    title_id: f(tags.titleId, "Unknown Title ID"),
    track: f(tags.trackNumber, ""),
    track_total: f(tags.trackTotal, ""),
  }
}

export class PathFormatter {
  readonly root: string
  readonly templates: PathTemplates
  private readonly truncate: number | undefined

  constructor(root: string, options: PathFormatterOptions = {}) {
    if (options.truncate !== undefined && (!Number.isInteger(options.truncate) || options.truncate < 1)) {
      throw new Error("paths: truncate must be a positive integer")
    }
    this.root = root.replace(/\/+$/, "")
    this.templates = { ...DEFAULT_TEMPLATES, ...options.templates }
    this.truncate = options.truncate
  }

  mediaPath(tags: Mp4Tags, extension: string, playlist: PlaylistInfo | null = null): string {
    const t = this.templates
    let folder: string
    let file: string
    if (tags.album) {
      folder = tags.compilation ? t.compilationFolder : t.albumFolder
      file = tags.discTotal !== undefined && tags.discTotal > 1 ? t.multiDiscFile : t.singleDiscFile
    } else {
      folder = t.noAlbumFolder
      file = t.noAlbumFile
    }
    return this.build(folder, file, fieldsOf(tags, playlist), extension)
  }

  playlistPath(playlist: PlaylistInfo): string {
    return this.build(this.templates.playlistFolder, this.templates.playlistFile, fieldsOf({}, playlist), ".m3u8")
  }

  private build(folderTemplate: string, fileTemplate: string, fields: Record<string, Field>, extension: string): string {
    if (!extension.startsWith(".") || extension.includes("/") || extension.includes("\\")) throw new Error("paths: invalid file extension")
    const parts: string[] = []
    for (const [isFile, template] of [[false, folderTemplate], [true, fileTemplate]] as Array<[boolean, string]>) {
      const segments = template.split("/")
      if (segments.some(segment => segment === "")) throw new Error("paths: templates must not contain empty path components")
      segments.forEach((segment: string, index: number) => {
        const filePart = isFile && index === segments.length - 1
        parts.push(sanitizeComponent(render(segment, fields), !filePart, filePart ? extension : "", this.truncate))
      })
    }
    return [this.root, ...parts].join("/")
  }
}

export function numberedPath(path: string, index: number): string {
  if (!Number.isInteger(index) || index < 1) throw new Error("paths: index must be positive")
  if (index === 1) return path
  const slash = path.lastIndexOf("/")
  const dir = path.slice(0, slash + 1)
  const name = path.slice(slash + 1)
  const dot = name.lastIndexOf(".")
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ""
  const suffix = ` ${index}${extension}`
  const available = 255 - utf8Length(suffix)
  if (available < 1) throw new Error("paths: cannot add a collision suffix")
  const chars = Array.from(stem)
  while (chars.length > 0 && utf8Length(chars.join("")) > available) chars.pop()
  return dir + (chars.length === 0 ? "_" : chars.join("")) + suffix
}
