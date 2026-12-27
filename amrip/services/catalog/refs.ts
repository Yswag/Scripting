import type { AbortSignal } from "scripting"

export type MediaType = "song" | "music-video" | "uploaded-video"

export type AudioTrait = "atmos" | "lossless" | "hi-res-lossless"

export interface Palette {
  background: string
  ink: string
  secondaryInk: string
}

export interface Artwork {
  url: string
  palette: Palette | null
}

export interface MediaSource {
  kind: "album" | "playlist" | "artist" | "library"
  id: string
  index: number
  title: string | null
}

export interface AlbumLink {
  id: string
  title: string
  storefront?: string
}

export interface MediaRef {
  type: MediaType
  id: string
  library: boolean
  catalogId: string | null | undefined
  title: string
  artist: string | null
  artwork: Artwork | null
  album: AlbumLink | null
  isrc: string | null
  playable: boolean
  durationMs: number | null
  discNumber?: number
  trackNumber?: number
  audioTraits?: AudioTrait[]
  source: MediaSource | null
}

export interface CollectionRef {
  type: "album" | "playlist"
  id: string
  library: boolean
  storefront?: string
  title: string
  artist: string | null
  artwork: Artwork | null
  audioTraits?: AudioTrait[]
}

export interface ArtistRef {
  id: string
  storefront?: string
  name: string
  artwork: Artwork | null
}

export type BrowseItem =
  | { kind: "media"; media: MediaRef }
  | { kind: "collection"; collection: CollectionRef }
  | { kind: "artist"; artist: ArtistRef }

export interface BrowsePage {
  items: BrowseItem[]
  next: string | null
}

export interface BrowseCategory {
  id: string
  title: string
  loadPage(cursor: string | null, signal?: AbortSignal): Promise<BrowsePage>
}

const MEDIA_TYPES: Record<string, [MediaType, boolean]> = {
  songs: ["song", false],
  "library-songs": ["song", true],
  "music-videos": ["music-video", false],
  "library-music-videos": ["music-video", true],
  "uploaded-videos": ["uploaded-video", false],
}

const COLLECTION_TYPES: Record<string, ["album" | "playlist", boolean]> = {
  albums: ["album", false],
  "library-albums": ["album", true],
  playlists: ["playlist", false],
  "library-playlists": ["playlist", true],
}

const AUDIO_TRAITS: readonly AudioTrait[] = ["atmos", "lossless", "hi-res-lossless"]

export function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null
}

function ordinal(value: unknown): number | undefined {
  return typeof value === "number" && value > 0 ? value : undefined
}

function hexColor(value: unknown): string | null {
  return typeof value === "string" && /^[0-9a-f]{6}$/i.test(value) ? `#${value}` : null
}

function paletteOf(artwork: any): Palette | null {
  const background = hexColor(artwork?.bgColor)
  const ink = hexColor(artwork?.textColor1)
  if (background === null || ink === null) return null
  return { background, ink, secondaryInk: hexColor(artwork.textColor3) ?? ink }
}

function catalogEntry(item: any): any {
  const data = item?.relationships?.catalog?.data
  return Array.isArray(data) ? data[0] : undefined
}

function artworkOf(item: any): Artwork | null {
  const own = item?.attributes?.artwork
  const matched = catalogEntry(item)?.attributes?.artwork
  const url = text(own?.url) ?? text(matched?.url)
  return url === null ? null : { url, palette: paletteOf(own) ?? paletteOf(matched) }
}

function audioTraitsOf(item: any): AudioTrait[] | undefined {
  const traits: unknown = item?.attributes?.audioTraits ?? catalogEntry(item)?.attributes?.audioTraits
  return Array.isArray(traits) && traits.length > 0 ? AUDIO_TRAITS.filter(trait => traits.includes(trait)) : undefined
}

function storefrontOf(attributes: any): string | undefined {
  return /^https:\/\/(?:classical\.)?music\.apple\.com\/([a-z]{2})\//.exec(text(attributes?.url) ?? "")?.[1]
}

function albumOf(item: any): AlbumLink | null {
  const attributes = item?.type === "songs" ? item.attributes : catalogEntry(item)?.attributes
  const id = /\/album\/(?:[^/?]+\/)?([0-9]+)(?:\?|$)/.exec(text(attributes?.url) ?? "")?.[1]
  return id === undefined ? null : { id, title: text(attributes.albumName) ?? "", storefront: storefrontOf(attributes) }
}

function catalogIdOf(item: any): string | null | undefined {
  const relationship = item?.relationships?.catalog
  if (relationship === undefined || relationship === null) return undefined
  return text(catalogEntry(item)?.id)
}

export function mediaRefOf(item: any, source: MediaSource | null = null): MediaRef | null {
  const mapped = MEDIA_TYPES[item?.type]
  const id = text(item?.id)
  if (mapped === undefined || id === null) return null
  const attributes = item.attributes ?? {}
  const [type, library] = mapped
  return {
    type,
    id,
    library,
    catalogId: library ? catalogIdOf(item) : id,
    title: text(attributes.name) ?? id,
    artist: text(attributes.artistName),
    artwork: artworkOf(item),
    album: albumOf(item),
    isrc: text(attributes.isrc) ?? text(catalogEntry(item)?.attributes?.isrc),
    playable: item.type !== "songs" || (attributes.playParams !== undefined && attributes.playParams !== null),
    durationMs: typeof attributes.durationInMillis === "number" ? attributes.durationInMillis : null,
    discNumber: ordinal(attributes.discNumber),
    trackNumber: ordinal(attributes.trackNumber),
    audioTraits: audioTraitsOf(item),
    source,
  }
}

export function collectionRefOf(item: any): CollectionRef | null {
  const mapped = COLLECTION_TYPES[item?.type]
  const id = text(item?.id)
  if (mapped === undefined || id === null) return null
  const attributes = item.attributes ?? {}
  return {
    type: mapped[0],
    id,
    library: mapped[1],
    storefront: mapped[1] ? undefined : storefrontOf(attributes),
    title: text(attributes.name) ?? id,
    artist: text(attributes.artistName) ?? text(attributes.curatorName),
    artwork: artworkOf(item),
    audioTraits: audioTraitsOf(item),
  }
}

export function artistRefOf(item: any): ArtistRef | null {
  const id = text(item?.id)
  if (item?.type !== "artists" || id === null) return null
  return { id, storefront: storefrontOf(item.attributes), name: text(item.attributes?.name) ?? id, artwork: artworkOf(item) }
}

export function browseItems(data: any[], source: Omit<MediaSource, "index"> | null, offset = 0): BrowseItem[] {
  const items: BrowseItem[] = []
  data.forEach((item: any, index: number) => {
    const collection = collectionRefOf(item)
    if (collection !== null) {
      items.push({ kind: "collection", collection })
      return
    }
    const artist = artistRefOf(item)
    if (artist !== null) {
      items.push({ kind: "artist", artist })
      return
    }
    const media = mediaRefOf(item, source === null ? null : { ...source, index: offset + index })
    if (media !== null) items.push({ kind: "media", media })
  })
  return items
}
