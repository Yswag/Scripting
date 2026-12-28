import { Path } from "scripting"
import type { Bytes } from "../spotify"
import { writeAtomic } from "./files"
import { fetchWithRetry } from "./http"
import { safeName } from "./paths"

export interface PlaylistOutputInfo {
  name: string
  imageUrl: string
}

export interface M3UResult {
  path: string
  written: number
}

export interface SavedPlaylist {
  path: string
  written: number
  coverPath?: string
}

export interface SavePlaylistOptions {
  onWarning?: (message: string) => void
}

function pathSegments(path: string): string[] {
  const segments: string[] = []
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") {
      if (segments.length > 0) segments.pop()
      continue
    }
    segments.push(part)
  }
  return segments
}

export function relativePath(from: string, to: string): string {
  const fromParts: string[] = pathSegments(from)
  const toParts: string[] = pathSegments(to)
  let common: number = 0
  while (common < fromParts.length && common < toParts.length && fromParts[common] === toParts[common]) common += 1
  const result: string[] = []
  for (let index = common; index < fromParts.length; index += 1) result.push("..")
  for (let index = common; index < toParts.length; index += 1) result.push(toParts[index])
  return result.join("/")
}

export function renderM3U(outputDirectory: string, name: string, links: string[], paths: Record<string, string>): { content: string; written: number } {
  const lines: string[] = ["#EXTM3U", "#PLAYLIST:" + name.replace(/\n/g, " ")]
  let written: number = 0
  for (const link of links) {
    const path: string | undefined = paths[link]
    if (path === undefined || path === "") continue
    lines.push("./" + relativePath(outputDirectory, path))
    written += 1
  }
  return { content: lines.join("\n") + "\n", written }
}

export function writeM3U(outputDirectory: string, name: string, links: string[], paths: Record<string, string>): M3UResult {
  const rendered = renderM3U(outputDirectory, name, links, paths)
  FileManager.createDirectorySync(outputDirectory, true)
  const target: string = Path.join(outputDirectory, safeName(name) + ".m3u8")
  FileManager.writeAsStringSync(target, rendered.content)
  return { path: target, written: rendered.written }
}

export function playlistCoverUrl(url: string): string {
  return url.replace("https://u.scdn.co/images/pl/default/", "https://i.scdn.co/image/")
}

function isPng(data: Bytes): boolean {
  return data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47 &&
    data[4] === 0x0d && data[5] === 0x0a && data[6] === 0x1a && data[7] === 0x0a
}

export async function downloadPlaylistCover(url: string, basePath: string): Promise<string> {
  const outcome = await fetchWithRetry(playlistCoverUrl(url))
  if (outcome.status !== 200) throw new Error("cover HTTP " + outcome.status)
  const data: Bytes = outcome.body
  if (data.length === 0 || data.length > 32 * 1024 * 1024) throw new Error("invalid cover size")
  const extension: string = isPng(data) ? ".png" : ".jpg"
  const path: string = basePath + extension
  writeAtomic(path, data)
  return path
}

export async function savePlaylist(
  outputDirectory: string,
  playlist: PlaylistOutputInfo,
  links: string[],
  paths: Record<string, string>,
  options: SavePlaylistOptions = {},
): Promise<SavedPlaylist> {
  const result: M3UResult = writeM3U(outputDirectory, playlist.name, links, paths)
  const saved: SavedPlaylist = { path: result.path, written: result.written }
  if (playlist.imageUrl !== "") {
    const basePath: string = result.path.endsWith(".m3u8") ? result.path.slice(0, result.path.length - ".m3u8".length) : result.path
    try {
      saved.coverPath = await downloadPlaylistCover(playlist.imageUrl, basePath)
    } catch (error) {
      options.onWarning?.("could not download playlist cover: " + (error instanceof Error ? error.message : String(error)))
    }
  }
  return saved
}
