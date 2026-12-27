import { decodeEntities } from "../encoding"
import type { Mp4Cover, Mp4Tags } from "../mp4"
import type { PlistValue } from "../plist"

type PlistDict = { [key: string]: PlistValue }

export function storeAssetMetadata(song: PlistDict): PlistDict | null {
  const assets = song.assets
  if (!Array.isArray(assets)) return null
  for (const entry of assets) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue
    const metadata = (entry as PlistDict).metadata
    if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)) continue
    const name = (metadata as PlistDict).itemName
    if (typeof name === "string" && name !== "") return metadata as PlistDict
  }
  return null
}

function text(metadata: PlistDict, key: string): string | undefined {
  const value = metadata[key]
  return typeof value === "string" && value !== "" ? decodeEntities(value) : undefined
}

function number(metadata: PlistDict, key: string): number | undefined {
  const value = metadata[key]
  if (value === null || value === undefined || value === "") return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined
}

function flag(metadata: PlistDict, key: string): boolean | undefined {
  const value = metadata[key]
  if (value === undefined) return undefined
  if (typeof value === "string") return !["false", "0", "no", ""].includes(value.toLowerCase())
  return Boolean(value)
}

export function tagsFromStoreMetadata(metadata: PlistDict, cover?: Mp4Cover): Mp4Tags {
  const title = text(metadata, "itemName")
  if (title === undefined) throw new Error("store tags: playback asset has no media title")
  const genre = text(metadata, "genre")
  const kind = metadata.kind
  const explicitValue = metadata.explicit
  let rating: number | undefined
  if (typeof explicitValue === "number") rating = explicitValue
  else if (typeof explicitValue === "string" && /^\d+$/.test(explicitValue)) rating = Number(explicitValue)
  const titleId = number(metadata, "itemId")
  return {
    title,
    artist: text(metadata, "artistName"),
    album: text(metadata, "playlistName"),
    albumArtist: text(metadata, "playlistArtistName"),
    titleSort: text(metadata, "sort-name"),
    artistSort: text(metadata, "sort-artist"),
    albumSort: text(metadata, "sort-album"),
    composer: text(metadata, "composerName"),
    composerSort: text(metadata, "sort-composer"),
    copyright: text(metadata, "copyright"),
    comment: text(metadata, "comments"),
    releaseDate: text(metadata, "releaseDate"),
    xid: text(metadata, "xid"),
    isrc: text(metadata, "isrc"),
    titleId: titleId !== undefined && titleId > 0 ? titleId : undefined,
    artistId: number(metadata, "artistId"),
    albumId: number(metadata, "playlistId"),
    composerId: number(metadata, "composerId"),
    genreId: number(metadata, "genreId"),
    storefront: number(metadata, "s"),
    mediaType: kind === "music-video" ? 6 : kind === "song" ? 1 : undefined,
    rating,
    compilation: flag(metadata, "compilation"),
    gapless: flag(metadata, "gapless"),
    trackNumber: number(metadata, "trackNumber"),
    trackTotal: number(metadata, "trackCount"),
    discNumber: number(metadata, "discNumber"),
    discTotal: number(metadata, "discCount"),
    genres: genre === undefined ? undefined : [genre],
    cover,
  }
}
