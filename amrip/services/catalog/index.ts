import type { AbortSignal } from "scripting"
import { AmpError, type AmpQuery, type AmpReader } from "../apple/amp"
import { homeSections, searchCatalog, type HomeSection, type SearchResult } from "./discover"
import { parseInput, type InputKind, type ParsedInput } from "./input"
import { MOSAIC_TRACKS, mosaicOf } from "./mosaic"
import { remainingItems } from "./pages"
import { artistRefOf, browseItems, collectionRefOf, mediaRefOf, text, type ArtistRef, type Artwork, type BrowseCategory, type BrowsePage, type CollectionRef, type MediaRef } from "./refs"

export { parseInput, type InputKind, type ParsedInput }
export { mediaRefOf }
export type { AlbumLink, ArtistRef, Artwork, AudioTrait, BrowseCategory, BrowseItem, BrowsePage, CollectionRef, MediaRef, MediaSource, MediaType, Palette } from "./refs"
export type { BrowseShelf, HomeSection, HomeSectionId, SearchGroup, SearchGroupId, SearchResult } from "./discover"

export interface Collection {
  ref: CollectionRef
  artists: ArtistRef[]
  mosaic: Artwork[]
  items: MediaRef[]
  complete: boolean
}

export interface Region {
  id: string
  name: string
}

export interface ArtistPage {
  artist: ArtistRef
  categories: BrowseCategory[]
}

export type Resolved =
  | { kind: "media"; media: MediaRef }
  | { kind: "collection"; collection: Collection }
  | { kind: "choices"; title: string; items: MediaRef[] }
  | { kind: "artist"; page: ArtistPage }
  | { kind: "library"; categories: BrowseCategory[] }

const ARTIST_COLLECTIONS: Array<[string, "views" | "relationships", string, string]> = [
  ["artist-main-albums", "views", "full-albums", "Main Albums"],
  ["artist-compilation-albums", "views", "compilation-albums", "Compilation Albums"],
  ["artist-live-albums", "views", "live-albums", "Live Albums"],
  ["artist-singles-eps", "views", "singles", "Singles & EPs"],
  ["artist-all-albums", "relationships", "albums", "All Albums"],
  ["artist-top-songs", "views", "top-songs", "Top Songs"],
  ["artist-music-videos", "relationships", "music-videos", "Music Videos"],
]

const LIBRARY_COLLECTIONS: Array<[string, string, string]> = [
  ["library-playlists", "playlists", "Playlists"],
  ["library-albums", "albums", "Albums"],
  ["library-songs", "songs", "Songs"],
  ["library-music-videos", "music-videos", "Music Videos"],
]

function single(json: any, label: string): any {
  const item = json?.data?.[0]
  if (item === undefined || item === null) throw new Error(`catalog: ${label} not found`)
  return item
}

const SEARCH_MEMORY = 30

function isMissing(error: unknown): boolean {
  return error instanceof AmpError && error.status === 404
}

export class Catalog {
  private readonly amp: AmpReader
  private region: string | null
  private readonly searches = new Map<string, SearchResult>()
  private readonly mosaics = new Map<string, Promise<Artwork[]>>()

  constructor(amp: AmpReader, region: string | null = null) {
    this.amp = amp
    this.region = region
  }

  setRegion(region: string | null): void {
    this.region = region
  }

  accountRegion(): Promise<string> {
    return this.amp.storefront()
  }

  async regions(language: string, signal?: AbortSignal): Promise<Region[]> {
    const json = await this.amp.get("/v1/storefronts", { l: language, limit: 200 }, signal)
    const data: any[] = Array.isArray(json?.data) ? json.data : []
    return data.flatMap((item: any): Region[] => {
      const id = text(item?.id)
      const name = text(item?.attributes?.name)
      return id === null || name === null ? [] : [{ id, name }]
    })
  }

  async resolve(input: string, signal?: AbortSignal): Promise<Resolved> {
    const parsed = parseInput(input)
    const current = await this.storefront()
    try {
      return await this.resolveIn(parsed, current, signal)
    } catch (error) {
      if (!isMissing(error) || parsed.library || parsed.storefront === null || parsed.storefront === current) throw error
      return this.resolveIn(parsed, parsed.storefront, signal)
    }
  }

  async search(term: string, signal?: AbortSignal): Promise<SearchResult> {
    const storefront = await this.storefront()
    const key = `${storefront} ${this.amp.language} ${term}`
    const known = this.searches.get(key)
    const result = known ?? await searchCatalog(this.amp, storefront, term, signal)
    this.searches.delete(key)
    this.searches.set(key, result)
    if (this.searches.size > SEARCH_MEMORY) this.searches.delete(this.searches.keys().next().value as string)
    return result
  }

  home(): HomeSection[] {
    return homeSections(this.amp, () => this.storefront())
  }

  async open(target: CollectionRef, signal?: AbortSignal, onPartial?: (partial: Collection) => void): Promise<Collection> {
    const path = await this.collectionPath(target)
    const query: Record<string, string> = target.library ? { include: "catalog" } : target.type === "album" ? { include: "artists" } : {}
    const tracksPath = `${path}/tracks`
    const tracksQuery: AmpQuery = target.library ? { limit: 100, include: "catalog" } : { limit: 100 }
    const [meta, first] = await Promise.all([
      this.amp.get(path, query, signal),
      this.amp.page(tracksPath, tracksQuery, signal),
    ])
    const item = meta?.data?.[0]
    const ref = collectionRefOf(item) ?? target
    const related: any[] = Array.isArray(item?.relationships?.artists?.data) ? item.relationships.artists.data : []
    const artists = related.map(artistRefOf).filter((artist): artist is ArtistRef => artist !== null)
    const mediaFrom = (tracks: any[], offset: number): MediaRef[] => tracks.flatMap((track: any, index: number) =>
      mediaRefOf(track, { kind: target.type, id: target.id, index: offset + index, title: ref.title }) ?? [])
    const leading = mediaFrom(first.items, 0)
    const mosaic = ref.type === "playlist" && ref.artwork === null ? mosaicOf(leading) : []
    if (first.next === null) return { ref, artists, mosaic, items: leading, complete: true }
    onPartial?.({ ref, artists, mosaic, items: leading, complete: false })
    const rest = await remainingItems(this.amp, tracksPath, tracksQuery, first, signal)
    return { ref, artists, mosaic, items: [...leading, ...mediaFrom(rest, first.items.length)], complete: true }
  }

  mosaic(target: CollectionRef): Promise<Artwork[]> {
    const known = this.mosaics.get(target.id)
    if (known !== undefined) return known
    const loading = this.loadMosaic(target).catch((error: unknown) => {
      this.mosaics.delete(target.id)
      throw error
    })
    this.mosaics.set(target.id, loading)
    return loading
  }

  async artist(target: Pick<ArtistRef, "id" | "storefront">, signal?: AbortSignal): Promise<ArtistPage> {
    const artistId = target.id
    const path = `/v1/catalog/${target.storefront ?? await this.storefront()}/artists/${artistId}`
    const json = await this.amp.get(path, {}, signal)
    if (json === null) throw new AmpError(404, "catalog: artist not found")
    const artist = artistRefOf(single(json, "artist"))
    if (artist === null) throw new Error(`catalog: invalid artist ${artistId}`)
    const categories: BrowseCategory[] = ARTIST_COLLECTIONS.map(([id, relation, name, title]) => ({
      id,
      title,
      loadPage: async (cursor: string | null, pageSignal?: AbortSignal): Promise<BrowsePage> => {
        const page = cursor !== null
          ? await this.amp.page(cursor, {}, pageSignal)
          : await this.amp.page(relation === "views" ? `${path}/view/${name}` : `${path}/${name}`, { limit: 25 }, pageSignal).catch((error: unknown) => {
            if (isMissing(error)) return { items: [], next: null }
            throw error
          })
        return { items: browseItems(page.items, { kind: "artist", id: artistId, title: artist.name }), next: page.next }
      },
    }))
    return { artist, categories }
  }

  library(): BrowseCategory[] {
    return LIBRARY_COLLECTIONS.map(([id, endpoint, title]) => ({
      id,
      title,
      loadPage: async (cursor: string | null, signal?: AbortSignal): Promise<BrowsePage> => {
        const offset = cursor === null ? 0 : Number(cursor)
        if (!Number.isInteger(offset) || offset < 0) throw new Error("catalog: invalid library cursor")
        const query: Record<string, string | number> = { limit: 100, offset, include: "catalog" }
        if (endpoint === "songs") query.extend = "extendedAssetUrls"
        const json = await this.amp.get(`/v1/me/library/${endpoint}`, query, signal)
        const data: any[] = Array.isArray(json?.data) ? json.data : []
        return {
          items: browseItems(data, { kind: "library", id: "library", title: null }, offset),
          next: data.length > 0 && json?.next ? String(offset + data.length) : null,
        }
      },
    }))
  }

  private async collectionPath(target: CollectionRef): Promise<string> {
    const base = target.library ? "/v1/me/library" : `/v1/catalog/${target.storefront ?? await this.storefront()}`
    return `${base}/${target.type === "album" ? "albums" : "playlists"}/${target.id}`
  }

  private async loadMosaic(target: CollectionRef): Promise<Artwork[]> {
    const json = await this.amp.get(`${await this.collectionPath(target)}/tracks`, { limit: MOSAIC_TRACKS })
    const data: any[] = Array.isArray(json?.data) ? json.data : []
    return mosaicOf(data.flatMap((track: any) => mediaRefOf(track) ?? []))
  }

  private async storefront(): Promise<string> {
    return this.region ?? this.amp.storefront()
  }

  private async resolveIn(parsed: ParsedInput, storefront: string, signal?: AbortSignal): Promise<Resolved> {
    const id = parsed.id as string
    switch (parsed.kind) {
      case "isrc": return this.resolveIsrc(id, storefront, signal)
      case "artist": return { kind: "artist", page: await this.artist({ id, storefront }, signal) }
      case "library": return { kind: "library", categories: this.library() }
      case "album":
      case "playlist": {
        const ref: CollectionRef = { type: parsed.kind, id, library: parsed.library, storefront, title: id, artist: null, artwork: null }
        return { kind: "collection", collection: await this.open(ref, signal) }
      }
      default: return { kind: "media", media: await this.media(parsed, storefront, signal) }
    }
  }

  private async media(parsed: ParsedInput, storefront: string, signal?: AbortSignal): Promise<MediaRef> {
    const id = parsed.id as string
    const base = parsed.library ? "/v1/me/library" : `/v1/catalog/${storefront}`
    const resource = parsed.kind === "song" ? "songs" : parsed.kind === "music-video" ? "music-videos" : "uploaded-videos"
    if (parsed.library && parsed.kind === "uploaded-video") throw new Error("catalog: uploaded videos do not support library IDs")
    const query: Record<string, string> = parsed.library ? { include: "catalog" } : {}
    const json = await this.amp.get(`${base}/${resource}/${id}`, query, signal)
    if (json === null) throw new AmpError(404, `catalog: ${parsed.kind} ${id} is unavailable in this storefront`)
    const ref = mediaRefOf(single(json, parsed.kind))
    if (ref === null) throw new Error(`catalog: unsupported media type for ${id}`)
    return ref
  }

  private async resolveIsrc(isrc: string, storefront: string, signal?: AbortSignal): Promise<Resolved> {
    const kinds = ["songs", "music-videos"]
    const replies = await Promise.all(kinds.map(kind =>
      this.amp.get(`/v1/catalog/${storefront}/${kind}`, { "filter[isrc]": isrc, l: this.amp.language }, signal)))
    const items: MediaRef[] = []
    const seen = new Set<string>()
    replies.forEach((reply: any, index: number) => {
      const data = reply?.data ?? []
      if (!Array.isArray(data)) throw new Error("catalog: invalid ISRC lookup response")
      for (const item of data) {
        if (item?.type !== kinds[index] || typeof item.id !== "string" || item.id === "") throw new Error("catalog: invalid ISRC match")
        const key = `${item.type}:${item.id}`
        if (seen.has(key)) continue
        seen.add(key)
        const ref = mediaRefOf(item)
        if (ref !== null) items.push(ref)
      }
    })
    if (items.length === 0) throw new Error(`catalog: no songs or music videos found for ISRC ${isrc}`)
    if (items.length === 1) return { kind: "media", media: items[0] }
    return { kind: "choices", title: isrc, items }
  }
}
