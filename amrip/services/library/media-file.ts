import type { Bytes } from "../encoding"
import { readMp3Tags } from "../id3"
import { readMp4AudioFormat, readMp4Tags, type Mp4AudioFormat, type Mp4Tags } from "../mp4"

const EXTENSION = /\.(m4a|mp4|m4v|mp3|aac)$/i
const UNKNOWN_ALBUM = "Unknown Album"
const VIDEO_TYPE = 6

export interface LibraryAlbum {
  key: string
  id: string | null
  title: string
  artist: string | null
}

export type AudioFormat = Mp4AudioFormat | { codec: "AAC" | "MP3"; bitDepth: null; sampleRate: null }

export interface MediaDescription {
  type: "song" | "video"
  title: string
  artist: string | null
  album: LibraryAlbum | null
  trackId: string | null
  isrc: string | null
  trackNumber: number | null
  discNumber: number | null
  audio: AudioFormat | null
}

export function isMediaFile(path: string): boolean {
  return EXTENSION.test(path)
}

export function stemOf(path: string): string {
  return path.replace(EXTENSION, "")
}

function readTags(path: string, cover: boolean): Mp4Tags {
  const extension = EXTENSION.exec(path)?.[1].toLowerCase()
  try {
    if (extension === "mp3") return readMp3Tags(path, { cover })
    return extension === "aac" ? {} : readMp4Tags(path, { cover })
  } catch {
    return {}
  }
}

function readAudio(path: string): AudioFormat | null {
  const extension = EXTENSION.exec(path)?.[1].toLowerCase()
  if (extension === "mp3") return { codec: "MP3", bitDepth: null, sampleRate: null }
  if (extension === "aac") return { codec: "AAC", bitDepth: null, sampleRate: null }
  try {
    return readMp4AudioFormat(path)
  } catch {
    return null
  }
}

function albumOf(tags: Mp4Tags, folders: string[]): LibraryAlbum | null {
  const folder = folders.length < 2 ? undefined : folders[folders.length - 1]
  const title = tags.album || (tags.title || folder === UNKNOWN_ALBUM ? undefined : folder)
  if (title === undefined) return null
  const artist = tags.albumArtist || (tags.compilation === true ? undefined : tags.artist || folders[0]) || null
  const id = tags.albumId ? String(tags.albumId) : null
  return { key: id === null ? `name:${artist ?? ""}/${title}` : `id:${id}`, id, title, artist }
}

export function describeMedia(root: string, path: string): MediaDescription {
  const tags = readTags(`${root}/${path}`, false)
  const folders = path.split("/")
  const name = folders.pop() ?? path
  const type = tags.mediaType === VIDEO_TYPE || /\.m4v$/i.test(name) ? "video" : "song"
  return {
    type,
    title: tags.title || stemOf(name),
    artist: tags.artist || (tags.title ? undefined : folders[0]) || null,
    album: albumOf(tags, folders),
    trackId: tags.titleId ? String(tags.titleId) : null,
    isrc: tags.isrc || null,
    trackNumber: tags.trackNumber ?? null,
    discNumber: tags.discNumber ?? null,
    audio: type === "video" ? null : readAudio(`${root}/${path}`),
  }
}

export function readCover(root: string, path: string): Bytes | null {
  return readTags(`${root}/${path}`, true).cover?.data ?? null
}
