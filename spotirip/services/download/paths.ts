import { Path } from "scripting"
import type { DateInfo, TrackInfo } from "../spotify"

export const DEFAULT_TEMPLATE: string = "{albumartist}/{album}/{track} - {title}.{ext}"

export type TemplateParameter = "albumartist" | "artist" | "album" | "title" | "track" | "disc" | "ext"

export const TEMPLATE_PARAMETERS: TemplateParameter[] = ["albumartist", "artist", "album", "title", "track", "disc", "ext"]

export type TemplateValues = Record<TemplateParameter, string>

export type DuplicateMode = "skip" | "replace" | "new"

export interface RenderPathOptions {
  template?: string
  outputDirectory: string
}

export interface OutputPathResolution {
  path: string
  skipped: boolean
}

const encoder = new TextEncoder()

function utf8Length(text: string): number {
  return encoder.encode(text).length
}

function trimFileName(value: string): string {
  let current: string = value
  while (true) {
    const trimmed: string = current.trim().replace(/^\.+|\.+$/g, "")
    if (trimmed === current) return trimmed
    current = trimmed
  }
}

export function safeName(value: string): string {
  let name: string = value.replace(/[\x00-\x1f/\\]+/g, "_")
  name = trimFileName(name)
  if (utf8Length(name) > 160) {
    let bytes: number = 0
    let cut: number = 0
    for (const character of name) {
      const size: number = utf8Length(character)
      if (bytes + size > 160) break
      bytes += size
      cut += character.length
    }
    name = trimFileName(name.slice(0, cut))
  }
  if (name === "") return "Unknown"
  return name
}

function isTemplateParameter(name: string): name is TemplateParameter {
  return (TEMPLATE_PARAMETERS as string[]).includes(name)
}

export function unknownTemplateParameters(template: string): string[] {
  return Array.from(template.matchAll(/\{([^{}]*)\}/g))
    .filter((match: RegExpMatchArray): boolean => !isTemplateParameter(match[1]))
    .map((match: RegExpMatchArray): string => match[0])
}

export function renderTemplate(template: string, values: TemplateValues): string[] {
  let rendered: string = template.replace(/\{([^{}]*)\}/g, (match: string, name: string): string => {
    if (!isTemplateParameter(name)) return match
    return name === "ext" ? values.ext : safeName(values[name])
  })
  if (!template.includes("{ext}")) rendered += "." + values.ext
  if (rendered.startsWith("/")) throw new Error("output template must stay within the destination directory")
  const segments: string[] = []
  for (const part of rendered.split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") {
      if (segments.length === 0) throw new Error("output template must stay within the destination directory")
      segments.pop()
      continue
    }
    segments.push(part)
  }
  if (segments.length === 0) throw new Error("output template produced an empty path")
  return segments
}

export function renderOutputPath(track: TrackInfo, extension: string, options: RenderPathOptions): string {
  const artist: string = track.artists.length > 0 ? track.artists[0].name : "Unknown"
  const albumArtist: string = track.album?.artists[0]?.name ?? ""
  const album: string = track.album !== null ? track.album.name : ""
  const segments: string[] = renderTemplate(options.template ?? DEFAULT_TEMPLATE, {
    artist,
    albumartist: albumArtist !== "" ? albumArtist : artist,
    album,
    title: track.name,
    track: String(track.number),
    disc: String(track.discNumber),
    ext: extension.startsWith(".") ? extension.slice(1) : extension,
  })
  return Path.join(options.outputDirectory, ...segments)
}

function isoDay(date: DateInfo | null): string {
  if (date === null || date.year <= 0 || date.month <= 0 || date.day <= 0) return ""
  return [String(date.year), String(date.month).padStart(2, "0"), String(date.day).padStart(2, "0")].join("-")
}

export function renderEpisodePath(track: TrackInfo, extension: string, outputDirectory: string): string {
  const show: string = safeName(track.album?.name ?? "")
  const day: string = isoDay(track.album?.date ?? null)
  const title: string = safeName(track.name)
  const stem: string = day !== "" ? safeName(day + " - " + title) : title
  return Path.join(outputDirectory, show, stem + extension)
}

function extensionOf(path: string): string {
  const slash: number = path.lastIndexOf("/")
  const dot: number = path.lastIndexOf(".")
  return dot > slash + 1 ? path.slice(dot) : ""
}

function findAvailable(path: string, reserved?: Set<string>): string {
  if (!FileManager.existsSync(path) && reserved?.has(path) !== true) return path
  const extension: string = extensionOf(path)
  const base: string = path.slice(0, path.length - extension.length)
  for (let index = 1; index < 10000; index += 1) {
    const candidate: string = base + " (" + index + ")" + extension
    if (!FileManager.existsSync(candidate) && reserved?.has(candidate) !== true) return candidate
  }
  throw new Error("no available filename for " + path)
}

export function resolveOutputPath(path: string, mode: DuplicateMode, reserved?: Set<string>): OutputPathResolution {
  if (mode === "skip" && FileManager.existsSync(path)) return { path, skipped: true }
  if (mode === "replace" && reserved?.has(path) !== true) {
    reserved?.add(path)
    return { path, skipped: false }
  }
  const chosen: string = findAvailable(path, reserved)
  reserved?.add(chosen)
  return { path: chosen, skipped: false }
}
