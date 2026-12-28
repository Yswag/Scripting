import { Path } from "scripting"
import { readFlacMetadata, readMp4Tags, readOggMetadata } from "../../services/media"
import { canonicalTrackLink } from "../../services/spotify"
import { clearLocalImageCache } from "../shared/artwork"
import { fileFormatLabel } from "../shared/ui"

export interface SavedTrack {
  path: string
  name: string
  title: string
  artist: string
  album: string
  albumArtist: string
  discNumber: number
  trackNumber: number
  ext: string
  folder: string
  size: number
  modifiedAt: number
  spotifyLink: string
}

export interface SavedAlbumGroup {
  key: string
  title: string
  artist: string
  coverPath: string
  tracks: SavedTrack[]
  size: number
  savedAt: number
}

interface CachedTrackEntry {
  size: number
  modifiedAt: number
  track: SavedTrack
}

const AUDIO_EXTENSIONS: ReadonlySet<string> = new Set([".flac", ".ogg", ".m4a", ".aac", ".mp3", ".opus", ".wav"])
const COVER_CACHE_DIRECTORY: string = Path.join(FileManager.appGroupDocumentsDirectory, "SpotiRip", "cache", "covers")
const trackMetaCache: Map<string, CachedTrackEntry> = new Map<string, CachedTrackEntry>()
const missingCoverStamp: Map<string, string> = new Map<string, string>()

function isTempFile(name: string): boolean {
  const lower: string = name.toLowerCase()
  return lower.endsWith(".part") || lower.endsWith(".tmp") || lower.endsWith(".raw") || lower.endsWith(".old") || lower.endsWith(".tag")
}

function isAudioFile(name: string): boolean {
  const lower: string = name.toLowerCase()
  const dot: number = lower.lastIndexOf(".")
  if (dot < 0) return false
  return AUDIO_EXTENSIONS.has(lower.slice(dot))
}

function stripExtension(name: string): string {
  const dot: number = name.lastIndexOf(".")
  return dot > 0 ? name.slice(0, dot) : name
}

function parsePositiveInt(raw: string | number | undefined): number {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
  if (typeof raw !== "string" || raw.trim() === "") return 0
  const parsed: number = parseInt(raw.trim(), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function fallbackFromPath(name: string, folder: string): { title: string; artist: string; album: string; trackNumber: number } {
  const stem: string = stripExtension(name)
  const trackMatch: RegExpExecArray | null = /^(\d{1,3})\s*[-.]\s*(.+)$/.exec(stem)
  const trackNumber: number = trackMatch !== null ? parsePositiveInt(trackMatch[1]) : 0
  const title: string = trackMatch !== null ? trackMatch[2].trim() : stem
  const parts: string[] = folder.split("/").filter((part: string): boolean => part !== "")
  if (parts.length >= 2) {
    return { title, artist: parts[parts.length - 2], album: parts[parts.length - 1], trackNumber }
  }
  if (parts.length === 1) {
    return { title, artist: "", album: parts[0], trackNumber }
  }
  return { title, artist: "", album: "", trackNumber }
}

function hashKey(text: string): string {
  let h1: number = 0x811c9dc5
  let h2: number = 0x9e3779b1
  for (let index = 0; index < text.length; index += 1) {
    const code: number = text.charCodeAt(index)
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (code + index), 0x85ebca6b) >>> 0
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")
}

function readTrackMetadata(full: string, name: string, folder: string, size: number, modifiedAt: number): SavedTrack {
  const cached: CachedTrackEntry | undefined = trackMetaCache.get(full)
  if (cached !== undefined && cached.size === size && cached.modifiedAt === modifiedAt) {
    return cached.track
  }
  const fallback = fallbackFromPath(name, folder)
  let title: string = fallback.title
  let artist: string = fallback.artist
  let album: string = fallback.album
  let albumArtist: string = ""
  let discNumber: number = 0
  let trackNumber: number = fallback.trackNumber
  let spotifyLink: string = ""
  const lower: string = name.toLowerCase()

  try {
    if (lower.endsWith(".flac")) {
      const { tags } = readFlacMetadata(full, { cover: false })
      if (tags.TITLE) title = tags.TITLE
      if (tags.ARTIST) artist = tags.ARTIST
      if (tags.ALBUM) album = tags.ALBUM
      if (tags.ALBUMARTIST) albumArtist = tags.ALBUMARTIST
      const disc: number = parsePositiveInt(tags.DISCNUMBER)
      if (disc > 0) discNumber = disc
      const num: number = parsePositiveInt(tags.TRACKNUMBER)
      if (num > 0) trackNumber = num
      if (tags.SPOTIFY_URL) spotifyLink = canonicalTrackLink(tags.SPOTIFY_URL)
    } else if (lower.endsWith(".ogg")) {
      const { tags } = readOggMetadata(full, { cover: false })
      if (tags.TITLE) title = tags.TITLE
      if (tags.ARTIST) artist = tags.ARTIST
      if (tags.ALBUM) album = tags.ALBUM
      if (tags.ALBUMARTIST) albumArtist = tags.ALBUMARTIST
      const disc: number = parsePositiveInt(tags.DISCNUMBER)
      if (disc > 0) discNumber = disc
      const num: number = parsePositiveInt(tags.TRACKNUMBER)
      if (num > 0) trackNumber = num
      if (tags.SPOTIFY_URL) spotifyLink = canonicalTrackLink(tags.SPOTIFY_URL)
    } else if (lower.endsWith(".m4a") || lower.endsWith(".aac")) {
      const tags = readMp4Tags(full, { cover: false })
      if (tags.title) title = tags.title
      if (tags.artist) artist = tags.artist
      if (tags.album) album = tags.album
      if (tags.albumArtist) albumArtist = tags.albumArtist
      const disc: number = parsePositiveInt(tags.discNumber)
      if (disc > 0) discNumber = disc
      const num: number = parsePositiveInt(tags.trackNumber)
      if (num > 0) trackNumber = num
      if (tags.spotifyUrl) spotifyLink = canonicalTrackLink(tags.spotifyUrl)
    }
  } catch {}

  const track: SavedTrack = {
    path: full,
    name,
    title: title !== "" ? title : stripExtension(name),
    artist,
    album,
    albumArtist: albumArtist !== "" ? albumArtist : artist,
    discNumber,
    trackNumber,
    ext: fileFormatLabel(name),
    folder,
    size,
    modifiedAt,
    spotifyLink,
  }
  trackMetaCache.set(full, { size, modifiedAt, track })
  return track
}

function writeCoverFile(targetPath: string, bytes: Uint8Array): boolean {
  const tempPath: string = targetPath + ".tmp"
  let file: FileEntity | null = null
  try {
    FileManager.createDirectorySync(COVER_CACHE_DIRECTORY, true)
    if (FileManager.existsSync(tempPath)) FileManager.removeSync(tempPath)
    const data: Data | null = Data.fromUint8Array(bytes)
    if (data === null) return false
    file = FileEntity.openNewForWriting(tempPath)
    file.write(data)
    file.close()
    file = null
    if (FileManager.existsSync(targetPath)) FileManager.removeSync(targetPath)
    FileManager.renameSync(tempPath, targetPath)
    clearLocalImageCache(targetPath)
    return true
  } catch {
    if (file !== null) {
      try { file.close() } catch {}
    }
    try {
      if (FileManager.existsSync(tempPath)) FileManager.removeSync(tempPath)
    } catch {}
    return false
  }
}

function extractEmbeddedCover(track: SavedTrack): Uint8Array | null {
  const lower: string = track.name.toLowerCase()
  try {
    if (lower.endsWith(".flac")) {
      const { cover } = readFlacMetadata(track.path, { cover: true })
      return cover !== null && cover.data.length > 0 ? cover.data : null
    }
    if (lower.endsWith(".ogg")) {
      const { cover } = readOggMetadata(track.path, { cover: true })
      return cover !== null && cover.data.length > 0 ? cover.data : null
    }
    if (lower.endsWith(".m4a") || lower.endsWith(".aac")) {
      const tags = readMp4Tags(track.path, { cover: true })
      return tags.cover !== undefined && tags.cover.data.length > 0 ? tags.cover.data : null
    }
  } catch {}
  return null
}

function ensureGroupCover(groupKey: string, tracks: SavedTrack[], savedAt: number): string {
  const cachePath: string = Path.join(COVER_CACHE_DIRECTORY, hashKey(groupKey) + ".img")
  try {
    if (FileManager.existsSync(cachePath) && FileManager.statSync(cachePath).size > 0) {
      return cachePath
    }
  } catch {}
  const stamp: string = String(tracks.length) + ":" + String(savedAt)
  if (missingCoverStamp.get(groupKey) === stamp) return ""
  const candidates: SavedTrack[] = tracks.slice(0, 3)
  for (const candidate of candidates) {
    const coverBytes: Uint8Array | null = extractEmbeddedCover(candidate)
    if (coverBytes !== null && writeCoverFile(cachePath, coverBytes)) {
      missingCoverStamp.delete(groupKey)
      return cachePath
    }
  }
  missingCoverStamp.set(groupKey, stamp)
  return ""
}

export function scanSavedTracks(root: string): SavedTrack[] {
  const list: SavedTrack[] = []
  try {
    if (!FileManager.existsSync(root)) return list
    const entries: string[] = FileManager.readDirectorySync(root, true)
    for (const relative of entries) {
      if (isTempFile(relative) || !isAudioFile(relative)) continue
      const full: string = Path.join(root, relative)
      let stat: FileStat
      try {
        stat = FileManager.statSync(full)
      } catch {
        continue
      }
      if (stat.type.includes("Directory") || stat.type === "directory") continue
      const slash: number = relative.lastIndexOf("/")
      const name: string = slash >= 0 ? relative.slice(slash + 1) : relative
      const folder: string = slash >= 0 ? relative.slice(0, slash) : ""
      list.push(readTrackMetadata(full, name, folder, stat.size, stat.modificationDate))
    }
  } catch {}
  return list
}

function albumGroupKey(track: SavedTrack): string {
  if (track.album !== "") {
    const artistKey: string = (track.albumArtist !== "" ? track.albumArtist : track.artist).trim().toLowerCase()
    return "album:" + artistKey + "\0" + track.album.trim().toLowerCase()
  }
  if (track.folder !== "") {
    return "folder:" + track.folder.trim().toLowerCase()
  }
  return "file:" + track.path
}

function compareTrackOrder(left: SavedTrack, right: SavedTrack): number {
  const leftDisc: number = left.discNumber > 0 ? left.discNumber : 1
  const rightDisc: number = right.discNumber > 0 ? right.discNumber : 1
  if (leftDisc !== rightDisc) return leftDisc - rightDisc
  const leftTrack: number = left.trackNumber > 0 ? left.trackNumber : 9999
  const rightTrack: number = right.trackNumber > 0 ? right.trackNumber : 9999
  if (leftTrack !== rightTrack) return leftTrack - rightTrack
  return left.name.localeCompare(right.name)
}

export function groupSavedTracks(tracks: SavedTrack[]): SavedAlbumGroup[] {
  const buckets: Map<string, SavedTrack[]> = new Map<string, SavedTrack[]>()
  for (const track of tracks) {
    const key: string = albumGroupKey(track)
    const existing: SavedTrack[] | undefined = buckets.get(key)
    if (existing === undefined) buckets.set(key, [track])
    else existing.push(track)
  }
  const groups: SavedAlbumGroup[] = []
  for (const [key, unordered] of buckets) {
    const sorted: SavedTrack[] = unordered.slice().sort(compareTrackOrder)
    const first: SavedTrack = sorted[0]
    const alone: boolean = sorted.length === 1
    const size: number = sorted.reduce((sum: number, entry: SavedTrack): number => sum + entry.size, 0)
    const savedAt: number = sorted.reduce((latest: number, entry: SavedTrack): number => Math.max(latest, entry.modifiedAt), 0)
    const title: string = alone ? first.title : (first.album !== "" ? first.album : first.title)
    const artist: string = alone ? first.artist : (first.albumArtist !== "" ? first.albumArtist : first.artist)
    const coverPath: string = ensureGroupCover(key, sorted, savedAt)
    groups.push({
      key,
      title,
      artist,
      coverPath,
      tracks: sorted,
      size,
      savedAt,
    })
  }
  groups.sort((left: SavedAlbumGroup, right: SavedAlbumGroup): number => {
    if (left.savedAt !== right.savedAt) return right.savedAt - left.savedAt
    return left.title.localeCompare(right.title)
  })
  return groups
}

function pruneEmptyParents(filePath: string, root: string): void {
  const normalizedRoot: string = root.replace(/\/+$/, "")
  let dir: string = Path.dirname(filePath).replace(/\/+$/, "")
  while (dir.length > normalizedRoot.length && dir.startsWith(normalizedRoot + "/")) {
    try {
      const remaining: string[] = FileManager.readDirectorySync(dir)
      if (remaining.length > 0) break
      FileManager.removeSync(dir)
    } catch {
      break
    }
    dir = Path.dirname(dir).replace(/\/+$/, "")
  }
}

export function deleteSavedFiles(paths: string[], root: string): void {
  for (const path of paths) {
    try {
      if (FileManager.existsSync(path)) FileManager.removeSync(path)
    } catch {}
    trackMetaCache.delete(path)
    pruneEmptyParents(path, root)
  }
}
