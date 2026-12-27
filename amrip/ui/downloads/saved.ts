import type { Artwork, MediaRef } from "../../services/catalog"
import type { AudioFormat, LibraryTrack } from "../../services/library"
import type { SavedOrder } from "../../services/settings"

export interface SavedGroup {
  key: string
  title: string
  artist: string | null
  albumId: string | null
  artwork: Artwork | null
  tracks: LibraryTrack[]
  size: number
  savedAt: number
}

export function artworkOf({ cover }: LibraryTrack): Artwork | null {
  return cover === null ? null : { url: cover.path, palette: cover.palette }
}

function byPosition(left: LibraryTrack, right: LibraryTrack): number {
  return (left.discNumber ?? 1) - (right.discNumber ?? 1)
    || (left.trackNumber ?? Infinity) - (right.trackNumber ?? Infinity) || left.path.localeCompare(right.path)
}

function groupOf(key: string, unordered: LibraryTrack[]): SavedGroup {
  const tracks = [...unordered].sort(byPosition)
  const [first] = tracks
  const alone = tracks.length === 1
  const covered = tracks.find(track => track.cover !== null)
  return {
    key,
    title: alone ? first.title : first.album?.title ?? first.title,
    artist: alone ? first.artist : first.album?.artist ?? first.artist,
    albumId: first.album?.id ?? null,
    artwork: covered === undefined ? null : artworkOf(covered),
    tracks,
    size: tracks.reduce((sum, track) => sum + track.size, 0),
    savedAt: Math.max(...tracks.map(track => track.modifiedAt)),
  }
}

const COMPARE: Record<SavedOrder, (left: SavedGroup, right: SavedGroup) => number> = {
  recent: (left, right) => right.savedAt - left.savedAt,
  artist: (left, right) => (left.artist ?? "").localeCompare(right.artist ?? "") || left.title.localeCompare(right.title),
  size: (left, right) => right.size - left.size,
}

export function groupSaved(tracks: LibraryTrack[], order: SavedOrder): SavedGroup[] {
  const buckets = new Map<string, LibraryTrack[]>()
  for (const track of tracks) {
    const key = track.album?.key ?? `file:${track.path}`
    const bucket = buckets.get(key)
    if (bucket === undefined) buckets.set(key, [track])
    else bucket.push(track)
  }
  return [...buckets].map(([key, bucket]) => groupOf(key, bucket)).sort(COMPARE[order])
}

export function mediaOf(track: LibraryTrack): MediaRef | null {
  if (track.trackId === null) return null
  return {
    type: track.type === "video" ? "uploaded-video" : "song",
    id: track.trackId,
    library: false,
    catalogId: track.trackId,
    title: track.title,
    artist: track.artist,
    artwork: artworkOf(track),
    album: track.album === null || track.album.id === null ? null : { id: track.album.id, title: track.album.title },
    isrc: track.isrc,
    playable: true,
    durationMs: null,
    source: null,
  }
}

export function sizeText(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`
}

export function audioText({ codec, bitDepth, sampleRate }: AudioFormat): string {
  return bitDepth === null ? codec : `${codec} ${bitDepth}/${sampleRate / 1000}`
}

export function matcher(query: string): (...fields: Array<string | null | undefined>) => boolean {
  const wanted = query.normalize("NFKC").toLowerCase().trim()
  return (...fields) => wanted === "" || fields.some(field => (field ?? "").normalize("NFKC").toLowerCase().includes(wanted))
}
