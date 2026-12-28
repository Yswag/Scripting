import { fetch } from "scripting"
import type { SpotifySession } from "./session"
import { invalidateWebPlayer, queryHash, webPlayerCredentials, webPlayerHeaders } from "./weblogin"

const PATHFINDER_URL: string = "https://api-partner.spotify.com/pathfinder/v2/query"
const DESKTOP_USER_AGENT: string = "Spotify/127700358 Linux/0 (go-librespot/dev)"

export type SearchKind = "track" | "album" | "artist" | "playlist" | "podcast" | "episode"

export interface SearchItem {
  kind: SearchKind
  uri: string
  name: string
  subtitle: string
  imageUrl: string
  durationMs: number
}

export interface SearchPage {
  kind: SearchKind
  total: number
  offset: number
  items: SearchItem[]
}

export interface UnifiedSearchResult {
  topResults: SearchItem[]
  tracks: SearchItem[]
  artists: SearchItem[]
  albums: SearchItem[]
  playlists: SearchItem[]
  episodes: SearchItem[]
}

export interface PlaylistSummary {
  uri: string
  name: string
  owner: string
  description: string
  imageUrl: string
  accentHex: string
  trackCount: number
  followers: number
}

export interface PlaylistDetails extends PlaylistSummary {
  tracks: SearchItem[]
}

export interface ArtistBrief {
  uri: string
  name: string
  avatarUrl: string
}

export interface AlbumDetails {
  uri: string
  name: string
  albumType: string
  year: string
  label: string
  imageUrl: string
  accentHex: string
  artists: ArtistBrief[]
  tracks: SearchItem[]
}

export interface ArtistRelease {
  uri: string
  name: string
  year: string
  releaseType: string
  imageUrl: string
}

export interface ArtistOverview {
  uri: string
  name: string
  imageUrl: string
  accentHex: string
  monthlyListeners: number
  topTracks: SearchItem[]
  albums: ArtistRelease[]
  singles: ArtistRelease[]
}

export interface ShowDetails {
  uri: string
  name: string
  publisher: string
  imageUrl: string
  accentHex: string
}

export interface EpisodeItem extends SearchItem {
  publishedAt: number
}

export interface EpisodePage {
  total: number
  nextOffset: number | null
  items: EpisodeItem[]
}

export interface UserProfile {
  username: string
  name: string
  uri: string
  avatarUrl: string
  avatarColor: string
}

export type LibraryItemKind = "liked" | "playlist" | "album" | "artist" | "podcast"

export interface LibraryItem {
  kind: LibraryItemKind
  uri: string
  name: string
  subtitle: string
  imageUrl: string
  accentHex: string
  count: number
  pinned: boolean
}

export interface LibraryPage {
  total: number
  items: LibraryItem[]
}

const SEARCH_OPERATIONS: Record<SearchKind, string> = {
  track: "searchTracks",
  album: "searchAlbums",
  artist: "searchArtists",
  playlist: "searchPlaylists",
  podcast: "searchPodcasts",
  episode: "searchFullEpisodes",
}

const SEARCH_SECTIONS: Record<SearchKind, string> = {
  track: "tracksV2",
  album: "albumsV2",
  artist: "artists",
  playlist: "playlists",
  podcast: "podcasts",
  episode: "episodes",
}

class PathfinderStatusError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = "PathfinderStatusError"
    this.status = status
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function str(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function isEmptyData(data: unknown): boolean {
  const obj = record(data)
  if (obj === null) return false
  const values: unknown[] = Object.values(obj)
  return values.length > 0 && values.every((value: unknown): boolean => value === null)
}

async function requestHeaders(session: SpotifySession | null, forceNew: boolean = false): Promise<Record<string, string>> {
  if (session !== null && !session.isAnonymous) {
    if (forceNew) await session.refresh()
    const token: string = await session.accessToken()
    return {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "Authorization": "Bearer " + token,
      "Client-Token": session.clientToken,
      "User-Agent": DESKTOP_USER_AGENT,
    }
  }
  return webPlayerHeaders(await webPlayerCredentials(forceNew))
}

async function execute(session: SpotifySession | null, operationName: string, hash: string, variables: Record<string, unknown>): Promise<unknown> {
  let forceNew: boolean = false
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const headers: Record<string, string> = await requestHeaders(session, forceNew)
    const response = await fetch(PATHFINDER_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({
        operationName,
        variables,
        extensions: { persistedQuery: { version: 1, sha256Hash: hash } },
      }),
      timeout: 30,
    })
    const text: string = await response.text()
    if (response.status === 401 && !forceNew) {
      forceNew = true
      continue
    }
    if (response.status !== 200) {
      throw new PathfinderStatusError(response.status, "pathfinder " + operationName + " HTTP " + response.status + ": " + text.slice(0, 200))
    }
    let parsed: { data?: unknown; errors?: unknown }
    try {
      parsed = JSON.parse(text) as { data?: unknown; errors?: unknown }
    } catch {
      throw new Error("pathfinder " + operationName + " returned invalid JSON")
    }
    const messages: string[] = arrayOf(parsed.errors).map((entry: unknown): string => str(record(entry)?.message)).filter((message: string): boolean => message !== "")
    if (parsed.data === undefined || parsed.data === null || isEmptyData(parsed.data)) {
      throw new Error("pathfinder " + operationName + " failed" + (messages.length > 0 ? ": " + messages.join("; ") : ""))
    }
    return parsed.data
  }
  throw new Error("pathfinder " + operationName + " unauthorized")
}

export async function pathfinderQuery(session: SpotifySession | null, operationName: string, variables: Record<string, unknown>): Promise<unknown> {
  let hash: string = await queryHash(operationName)
  try {
    return await execute(session, operationName, hash, variables)
  } catch (error) {
    if (error instanceof PathfinderStatusError && error.status === 412) {
      invalidateWebPlayer()
      hash = await queryHash(operationName)
      return await execute(session, operationName, hash, variables)
    }
    throw error
  }
}

function imageUrlFromSources(value: unknown): string {
  let best = ""
  let bestWidth = -1
  for (const entry of arrayOf(value)) {
    const source = record(entry)
    if (source === null) continue
    const url: string = str(source.url)
    if (url === "") continue
    const width: number = num(source.width)
    if (width > bestWidth) {
      bestWidth = width
      best = url
    }
  }
  return best
}

function imageOf(value: unknown): string {
  const obj = record(value)
  if (obj === null) return ""
  const direct: string = imageUrlFromSources(obj.sources)
  if (direct !== "") return direct
  const visual: Record<string, unknown> | null = record(obj.visualIdentity)
  if (visual !== null) {
    const square: Record<string, unknown> | null = record(visual.squareCoverImage)
    const url: string = square !== null ? imageUrlFromSources(square.sources) : ""
    if (url !== "") return url
  }
  const visuals: Record<string, unknown> | null = record(obj.visuals)
  if (visuals !== null) {
    const avatar: Record<string, unknown> | null = record(visuals.avatarImage)
    const url: string = avatar !== null ? imageUrlFromSources(avatar.sources) : ""
    if (url !== "") return url
  }
  return ""
}

function artistsOf(data: Record<string, unknown>): string {
  const artists: Record<string, unknown> | null = record(data.artists)
  if (artists === null) return ""
  const names: string[] = []
  for (const entry of arrayOf(artists.items)) {
    const item: Record<string, unknown> | null = record(entry)
    const profile: Record<string, unknown> | null = item !== null ? record(item.profile) : null
    const name: string = profile !== null ? str(profile.name) : ""
    if (name !== "") names.push(name)
  }
  return names.join(", ")
}

function extractedColorHex(value: unknown): string {
  const obj = record(value)
  if (obj === null) return ""
  const extracted: Record<string, unknown> | null = record(obj.extractedColors)
  const dark: Record<string, unknown> | null = extracted !== null ? record(extracted.colorDark) : null
  const hex: string = dark !== null ? str(dark.hex) : ""
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) return hex
  return ""
}

function ownerNameOf(meta: Record<string, unknown>): string {
  const owner: Record<string, unknown> | null = record(meta.ownerV2)
  const ownerData: Record<string, unknown> | null = owner !== null ? record(owner.data) : null
  if (ownerData !== null) {
    const display: string = str(ownerData.name)
    if (display !== "") return display
    const username: string = str(ownerData.username)
    if (username !== "") return username
  }
  const members: Record<string, unknown> | null = record(meta.members)
  if (members !== null) {
    for (const entry of arrayOf(members.items)) {
      const item: Record<string, unknown> | null = record(entry)
      if (item === null || item.isOwner !== true) continue
      const user: Record<string, unknown> | null = record(item.user)
      const userData: Record<string, unknown> | null = user !== null ? record(user.data) : null
      if (userData === null) continue
      const display: string = str(userData.name)
      if (display !== "") return display
      const username: string = str(userData.username)
      if (username !== "") return username
    }
  }
  return ""
}

function rgbIntToHex(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return ""
  const masked: number = Math.floor(value) & 0xffffff
  return "#" + masked.toString(16).padStart(6, "0")
}

function itemFromPayload(kind: SearchKind, data: Record<string, unknown>, fallbackUri: string = ""): SearchItem | null {
  const uri: string = str(data.uri) !== "" ? str(data.uri) : fallbackUri
  if (uri === "") return null
  if (kind === "track") {
    const album: Record<string, unknown> | null = record(data.albumOfTrack)
    const duration: Record<string, unknown> | null = record(data.duration) ?? record(data.trackDuration)
    const artists: string = artistsOf(data) !== "" ? artistsOf(data) : (album !== null ? artistsOf(album) : "")
    return {
      kind,
      uri,
      name: str(data.name),
      subtitle: artists,
      imageUrl: album !== null ? imageOf(album.coverArt) : "",
      durationMs: duration !== null ? num(duration.totalMilliseconds) : 0,
    }
  }
  if (kind === "album") {
    return { kind, uri, name: str(data.name), subtitle: artistsOf(data), imageUrl: imageOf(data.coverArt), durationMs: 0 }
  }
  if (kind === "artist") {
    const profile: Record<string, unknown> | null = record(data.profile)
    return { kind, uri, name: profile !== null ? str(profile.name) : "", subtitle: "", imageUrl: imageOf(data), durationMs: 0 }
  }
  if (kind === "playlist") {
    const owner: Record<string, unknown> | null = record(data.ownerV2)
    const ownerData: Record<string, unknown> | null = owner !== null ? record(owner.data) : null
    const images: Record<string, unknown> | null = record(data.images)
    const first: Record<string, unknown> | null = images !== null && arrayOf(images.items).length > 0 ? record(arrayOf(images.items)[0]) : null
    const ownerName: string = ownerData !== null ? (str(ownerData.username) !== "" ? str(ownerData.username) : str(ownerData.name)) : ""
    return { kind, uri, name: str(data.name), subtitle: ownerName, imageUrl: first !== null ? imageUrlFromSources(first.sources) : "", durationMs: 0 }
  }
  if (kind === "podcast") {
    const publisher: Record<string, unknown> | null = record(data.publisher)
    return { kind, uri, name: str(data.name), subtitle: publisher !== null ? str(publisher.name) : "", imageUrl: imageOf(data.coverArt), durationMs: 0 }
  }
  const podcast: Record<string, unknown> | null = record(data.podcastV2)
  const show: Record<string, unknown> | null = podcast !== null ? record(podcast.data) : null
  const duration: Record<string, unknown> | null = record(data.duration) ?? record(data.trackDuration)
  return {
    kind,
    uri,
    name: str(data.name),
    subtitle: show !== null ? str(show.name) : "",
    imageUrl: imageOf(data.coverArt),
    durationMs: duration !== null ? num(duration.totalMilliseconds) : 0,
  }
}

function searchVariables(term: string, kind: SearchKind, offset: number, limit: number): Record<string, unknown> {
  const variables: Record<string, unknown> = { searchTerm: term, offset, limit, includeEpisodeContentRatingsV2: true }
  if (kind !== "episode") {
    variables.numberOfTopResults = 20
    variables.includeAudiobooks = true
    variables.includePreReleases = false
    variables.includeAuthors = true
  }
  return variables
}

function parseSearchSection(section: Record<string, unknown> | null, kind: SearchKind): SearchItem[] {
  if (section === null) return []
  const items: SearchItem[] = []
  for (const entry of arrayOf(section.items)) {
    const wrapper: Record<string, unknown> | null = record(entry)
    if (wrapper === null) continue
    const inner: Record<string, unknown> = record(wrapper.item) ?? wrapper
    const payload: Record<string, unknown> | null = record(inner.data)
    if (payload === null) continue
    const item: SearchItem | null = itemFromPayload(kind, payload)
    if (item !== null) items.push(item)
  }
  return items
}

function searchKindFromTypename(typeName: string): SearchKind | null {
  if (typeName === "Track") return "track"
  if (typeName === "Artist") return "artist"
  if (typeName === "Album") return "album"
  if (typeName === "Playlist") return "playlist"
  if (typeName === "Episode") return "episode"
  return null
}

export async function searchSpotify(session: SpotifySession | null, term: string, kind: SearchKind, offset: number = 0, limit: number = 20): Promise<SearchPage> {
  const query: string = term.trim()
  if (query === "") return { kind, total: 0, offset, items: [] }
  const operation: string = SEARCH_OPERATIONS[kind]
  const data = await pathfinderQuery(session, operation, searchVariables(query, kind, offset, limit))
  const search: Record<string, unknown> | null = record(record(data)?.searchV2)
  if (search === null) throw new Error("pathfinder " + operation + " returned no search results")
  const section: Record<string, unknown> | null = record(search[SEARCH_SECTIONS[kind]])
  if (section === null) return { kind, total: 0, offset, items: [] }
  const items: SearchItem[] = parseSearchSection(section, kind)
  const total: number = typeof section.totalCount === "number" ? section.totalCount : offset + items.length
  return { kind, total, offset, items }
}

export async function searchAll(session: SpotifySession | null, term: string, limit: number = 10): Promise<UnifiedSearchResult> {
  const query: string = term.trim()
  if (query === "") return { topResults: [], tracks: [], artists: [], albums: [], playlists: [], episodes: [] }
  const data = await pathfinderQuery(session, "searchDesktop", {
    searchTerm: query,
    offset: 0,
    limit,
    numberOfTopResults: 5,
    includeAudiobooks: false,
    includeArtistHasConcertsField: false,
    includePreReleases: true,
    includeLocalConcertsField: false,
    includeAuthors: false,
  })
  const search: Record<string, unknown> | null = record(record(data)?.searchV2)
  if (search === null) throw new Error("pathfinder searchDesktop returned no search results")
  const topResults: SearchItem[] = []
  const seenTop: Set<string> = new Set<string>()
  const topSection: Record<string, unknown> | null = record(search.topResultsV2)
  if (topSection !== null) {
    for (const entry of arrayOf(topSection.itemsV2)) {
      const wrapper: Record<string, unknown> | null = record(entry)
      if (wrapper === null) continue
      const inner: Record<string, unknown> = record(wrapper.item) ?? wrapper
      const payload: Record<string, unknown> | null = record(inner.data)
      if (payload === null) continue
      const kind: SearchKind | null = searchKindFromTypename(str(payload.__typename))
      if (kind === null) continue
      const item: SearchItem | null = itemFromPayload(kind, payload)
      if (item === null || seenTop.has(item.uri)) continue
      seenTop.add(item.uri)
      topResults.push(item)
    }
  }
  return {
    topResults,
    tracks: parseSearchSection(record(search.tracksV2), "track"),
    artists: parseSearchSection(record(search.artists), "artist"),
    albums: parseSearchSection(record(search.albumsV2), "album"),
    playlists: parseSearchSection(record(search.playlists), "playlist"),
    episodes: parseSearchSection(record(search.episodes), "episode"),
  }
}

export async function fetchPlaylistSummary(session: SpotifySession | null, uri: string): Promise<PlaylistSummary> {
  const metaRaw = await pathfinderQuery(session, "fetchPlaylistMetadata", { uri, enableWatchFeedEntrypoint: false })
  const meta: Record<string, unknown> | null = record(record(metaRaw)?.playlistV2)
  if (meta === null) throw new Error("playlist not found")
  const images: Record<string, unknown> | null = record(meta.images)
  const firstImage: Record<string, unknown> | null = images !== null && arrayOf(images.items).length > 0 ? record(arrayOf(images.items)[0]) : null
  const content: Record<string, unknown> | null = record(meta.content)
  return {
    uri,
    name: str(meta.name),
    owner: ownerNameOf(meta),
    description: str(meta.description),
    imageUrl: firstImage !== null ? imageUrlFromSources(firstImage.sources) : imageOf(meta),
    accentHex: firstImage !== null ? extractedColorHex(firstImage) : "",
    trackCount: content !== null ? num(content.totalCount) : 0,
    followers: num(meta.followers),
  }
}

export async function fetchPlaylistDetails(session: SpotifySession | null, uri: string): Promise<PlaylistDetails> {
  const summary: PlaylistSummary = await fetchPlaylistSummary(session, uri)
  const tracks: SearchItem[] = []
  let offset: number = 0
  while (offset < 500) {
    const pageRaw = await pathfinderQuery(session, "fetchPlaylistContents", { uri, offset, limit: 100, enableWatchFeedEntrypoint: false, includeEpisodeContentRatingsV2: true })
    const content: Record<string, unknown> | null = record(record(record(pageRaw)?.playlistV2)?.content)
    if (content === null) break
    const items: unknown[] = arrayOf(content.items)
    for (const entry of items) {
      const wrapper: Record<string, unknown> | null = record(entry)
      const itemV2: Record<string, unknown> | null = wrapper !== null ? record(wrapper.itemV2) : null
      const payload: Record<string, unknown> | null = itemV2 !== null ? record(itemV2.data) : null
      if (payload === null) continue
      const kind: SearchKind = str(payload.__typename) === "Episode" ? "episode" : "track"
      const item: SearchItem | null = itemFromPayload(kind, payload)
      if (item !== null) tracks.push(item)
    }
    if (items.length === 0) break
    const total: number = num(content.totalCount)
    offset += items.length
    if (total > 0 ? offset >= total : items.length < 100) break
  }
  return {
    ...summary,
    trackCount: summary.trackCount > 0 ? summary.trackCount : tracks.length,
    tracks,
  }
}

function parseArtistReleases(section: Record<string, unknown> | null): ArtistRelease[] {
  if (section === null) return []
  const result: ArtistRelease[] = []
  const seen: Set<string> = new Set<string>()
  for (const entry of arrayOf(section.items)) {
    const item: Record<string, unknown> | null = record(entry)
    if (item === null) continue
    const releasesObj: Record<string, unknown> | null = record(item.releases)
    const candidates: unknown[] = releasesObj !== null ? arrayOf(releasesObj.items) : [item]
    for (const candidate of candidates) {
      const release: Record<string, unknown> | null = record(candidate)
      if (release === null) continue
      const uri: string = str(release.uri)
      if (uri === "" || seen.has(uri)) continue
      seen.add(uri)
      const date: Record<string, unknown> | null = record(release.date)
      const yearNum: number = date !== null ? num(date.year) : 0
      const iso: string = date !== null ? str(date.isoString) : ""
      const year: string = yearNum > 0 ? String(yearNum) : (iso.length >= 4 ? iso.slice(0, 4) : "")
      result.push({
        uri,
        name: str(release.name),
        year,
        releaseType: str(release.type),
        imageUrl: imageOf(release.coverArt),
      })
    }
  }
  return result
}

export async function fetchAlbumDetails(session: SpotifySession | null, uri: string): Promise<AlbumDetails> {
  const firstRaw = await pathfinderQuery(session, "getAlbum", { uri, locale: "", offset: 0, limit: 100 })
  const album: Record<string, unknown> | null = record(record(firstRaw)?.albumUnion)
  if (album === null) throw new Error("album not found")
  const coverArt: Record<string, unknown> | null = record(album.coverArt)
  const imageUrl: string = coverArt !== null ? imageUrlFromSources(coverArt.sources) : ""
  const accentHex: string = coverArt !== null ? extractedColorHex(coverArt) : ""
  const dateObj: Record<string, unknown> | null = record(album.date)
  const isoDate: string = dateObj !== null ? str(dateObj.isoString) : ""
  const yearNum: number = dateObj !== null ? num(dateObj.year) : 0
  const year: string = yearNum > 0 ? String(yearNum) : (isoDate.length >= 4 ? isoDate.slice(0, 4) : "")
  const artistsObj: Record<string, unknown> | null = record(album.artists)
  const artists: ArtistBrief[] = []
  if (artistsObj !== null) {
    for (const entry of arrayOf(artistsObj.items)) {
      const row: Record<string, unknown> | null = record(entry)
      const profile: Record<string, unknown> | null = row !== null ? record(row.profile) : null
      if (row === null || profile === null) continue
      const artistUri: string = str(row.uri)
      const name: string = str(profile.name)
      if (name === "") continue
      artists.push({ uri: artistUri, name, avatarUrl: imageOf(row) })
    }
  }
  const tracks: SearchItem[] = []
  const appendTracks = (tracksObj: Record<string, unknown> | null): { count: number; total: number } => {
    if (tracksObj === null) return { count: 0, total: 0 }
    const items: unknown[] = arrayOf(tracksObj.items)
    for (const entry of items) {
      const wrapper: Record<string, unknown> | null = record(entry)
      const track: Record<string, unknown> | null = wrapper !== null ? record(wrapper.track) : null
      if (track === null) continue
      const trackUri: string = str(track.uri)
      if (trackUri === "") continue
      const duration: Record<string, unknown> | null = record(track.duration)
      tracks.push({
        kind: "track",
        uri: trackUri,
        name: str(track.name),
        subtitle: artistsOf(track),
        imageUrl,
        durationMs: duration !== null ? num(duration.totalMilliseconds) : 0,
      })
    }
    return { count: items.length, total: num(tracksObj.totalCount) }
  }
  const firstPage = appendTracks(record(album.tracksV2))
  let offset: number = firstPage.count
  while (firstPage.total > offset && offset < 500) {
    const pageRaw = await pathfinderQuery(session, "getAlbum", { uri, locale: "", offset, limit: 100 })
    const nextAlbum: Record<string, unknown> | null = record(record(pageRaw)?.albumUnion)
    const nextPage = appendTracks(nextAlbum !== null ? record(nextAlbum.tracksV2) : null)
    if (nextPage.count === 0) break
    offset += nextPage.count
  }
  return {
    uri,
    name: str(album.name),
    albumType: str(album.type),
    year,
    label: str(album.label),
    imageUrl,
    accentHex,
    artists,
    tracks,
  }
}

export async function fetchArtistOverview(session: SpotifySession | null, uri: string): Promise<ArtistOverview> {
  const raw = await pathfinderQuery(session, "queryArtistOverview", { uri, locale: "" })
  const artist: Record<string, unknown> | null = record(record(raw)?.artistUnion)
  if (artist === null) throw new Error("artist not found")
  const profile: Record<string, unknown> | null = record(artist.profile)
  const stats: Record<string, unknown> | null = record(artist.stats)
  const visuals: Record<string, unknown> | null = record(artist.visuals)
  const avatar: Record<string, unknown> | null = visuals !== null ? record(visuals.avatarImage) : null
  const headerObj: Record<string, unknown> | null = record(artist.headerImage)
  const headerData: Record<string, unknown> | null = headerObj !== null ? record(headerObj.data) : null
  const avatarUrl: string = avatar !== null ? imageUrlFromSources(avatar.sources) : ""
  const headerUrl: string = headerData !== null ? imageUrlFromSources(headerData.sources) : ""
  const accentHex: string = extractedColorHex(avatar) !== "" ? extractedColorHex(avatar) : extractedColorHex(headerData)
  const discography: Record<string, unknown> | null = record(artist.discography)
  const topTracksObj: Record<string, unknown> | null = discography !== null ? record(discography.topTracks) : null
  const topTracks: SearchItem[] = []
  if (topTracksObj !== null) {
    for (const entry of arrayOf(topTracksObj.items)) {
      const wrapper: Record<string, unknown> | null = record(entry)
      const track: Record<string, unknown> | null = wrapper !== null ? record(wrapper.track) : null
      if (track === null) continue
      const item: SearchItem | null = itemFromPayload("track", track)
      if (item !== null) topTracks.push(item)
    }
  }
  return {
    uri,
    name: profile !== null ? str(profile.name) : "",
    imageUrl: avatarUrl !== "" ? avatarUrl : headerUrl,
    accentHex,
    monthlyListeners: stats !== null ? num(stats.monthlyListeners) : 0,
    topTracks,
    albums: parseArtistReleases(discography !== null ? record(discography.albums) : null),
    singles: parseArtistReleases(discography !== null ? record(discography.singles) : null),
  }
}

export async function fetchShowDetails(session: SpotifySession | null, uri: string): Promise<ShowDetails> {
  const raw = await pathfinderQuery(session, "queryShowMetadataV2", { uri })
  const show: Record<string, unknown> | null = record(record(raw)?.podcastUnionV2)
  if (show === null || str(show.name) === "") throw new Error("show not found")
  return {
    uri,
    name: str(show.name),
    publisher: str(record(show.publisher)?.name),
    imageUrl: imageOf(show.coverArt),
    accentHex: extractedColorHex(show.coverArt),
  }
}

export async function fetchShowEpisodes(session: SpotifySession | null, uri: string, offset: number = 0, limit: number = 50): Promise<EpisodePage> {
  const raw = await pathfinderQuery(session, "queryPodcastEpisodes", { uri, offset, limit, includeEpisodeContentRatingsV2: true })
  const page: Record<string, unknown> | null = record(record(record(raw)?.podcastUnionV2)?.episodesV2)
  if (page === null) throw new Error("show not found")
  const rows: unknown[] = arrayOf(page.items)
  const items: EpisodeItem[] = []
  for (const row of rows) {
    const entity: Record<string, unknown> | null = record(record(row)?.entity)
    const payload: Record<string, unknown> | null = record(entity?.data)
    if (entity === null || payload === null || str(payload.name) === "") continue
    const item: SearchItem | null = itemFromPayload("episode", payload, str(entity._uri))
    if (item === null) continue
    const published: number = Date.parse(str(record(payload.releaseDate)?.isoString))
    items.push({ ...item, publishedAt: Number.isFinite(published) ? published : 0 })
  }
  const end: number = offset + rows.length
  const total: number = num(page.totalCount)
  return { total, nextOffset: rows.length > 0 && end < total ? end : null, items }
}

export async function fetchUserProfile(session: SpotifySession): Promise<UserProfile> {
  const raw = await pathfinderQuery(session, "profileAttributes", {})
  const profile: Record<string, unknown> | null = record(record(record(raw)?.me)?.profile)
  if (profile === null) {
    return { username: session.username, name: session.username, uri: "", avatarUrl: "", avatarColor: "" }
  }
  const username: string = str(profile.username) !== "" ? str(profile.username) : session.username
  const name: string = str(profile.name) !== "" ? str(profile.name) : username
  const avatar: Record<string, unknown> | null = record(profile.avatar)
  return {
    username,
    name,
    uri: str(profile.uri),
    avatarUrl: avatar !== null ? imageUrlFromSources(avatar.sources) : "",
    avatarColor: rgbIntToHex(num(profile.avatarBackgroundColor)),
  }
}

export async function fetchUserLibrary(session: SpotifySession, offset: number = 0, limit: number = 100): Promise<LibraryPage> {
  const raw = await pathfinderQuery(session, "libraryV3", {
    filters: [],
    order: null,
    textFilter: "",
    features: ["LIKED_SONGS", "YOUR_EPISODES_V2", "PRERELEASES", "EVENTS"],
    limit,
    offset,
    flatten: false,
    expandedFolders: [],
    folderUri: null,
    includeFoldersWhenFlattening: true,
  })
  const page: Record<string, unknown> | null = record(record(record(raw)?.me)?.libraryV3)
  if (page === null) return { total: 0, items: [] }
  const items: LibraryItem[] = []
  for (const entry of arrayOf(page.items)) {
    const row: Record<string, unknown> | null = record(entry)
    const wrapper: Record<string, unknown> | null = row !== null ? record(row.item) : null
    const data: Record<string, unknown> | null = wrapper !== null ? record(wrapper.data) : null
    if (row === null || wrapper === null || data === null) continue
    const typeName: string = str(data.__typename)
    const uri: string = str(data.uri) !== "" ? str(data.uri) : str(wrapper._uri)
    const pinned: boolean = row.pinned === true
    if (typeName === "PseudoPlaylist") {
      if (uri !== "spotify:collection:tracks") continue
      const image: Record<string, unknown> | null = record(data.image)
      items.push({
        kind: "liked",
        uri,
        name: "已按讚的歌曲",
        subtitle: "",
        imageUrl: image !== null ? imageUrlFromSources(image.sources) : "",
        accentHex: image !== null ? extractedColorHex(image) : "#5018F0",
        count: num(data.count),
        pinned,
      })
      continue
    }
    if (typeName === "Playlist") {
      if (uri === "") continue
      const images: Record<string, unknown> | null = record(data.images)
      const firstImage: Record<string, unknown> | null = images !== null && arrayOf(images.items).length > 0 ? record(arrayOf(images.items)[0]) : null
      items.push({
        kind: "playlist",
        uri,
        name: str(data.name),
        subtitle: ownerNameOf(data),
        imageUrl: firstImage !== null ? imageUrlFromSources(firstImage.sources) : "",
        accentHex: firstImage !== null ? extractedColorHex(firstImage) : "",
        count: 0,
        pinned,
      })
      continue
    }
    if (typeName === "Album") {
      if (uri === "") continue
      const cover: Record<string, unknown> | null = record(data.coverArt)
      items.push({
        kind: "album",
        uri,
        name: str(data.name),
        subtitle: artistsOf(data),
        imageUrl: cover !== null ? imageUrlFromSources(cover.sources) : "",
        accentHex: cover !== null ? extractedColorHex(cover) : "",
        count: 0,
        pinned,
      })
      continue
    }
    if (typeName === "Artist") {
      if (uri === "") continue
      const profile: Record<string, unknown> | null = record(data.profile)
      const visuals: Record<string, unknown> | null = record(data.visuals)
      const avatar: Record<string, unknown> | null = visuals !== null ? record(visuals.avatarImage) : null
      items.push({
        kind: "artist",
        uri,
        name: profile !== null ? str(profile.name) : "",
        subtitle: "",
        imageUrl: avatar !== null ? imageUrlFromSources(avatar.sources) : "",
        accentHex: avatar !== null ? extractedColorHex(avatar) : "",
        count: 0,
        pinned,
      })
      continue
    }
    if (typeName === "Podcast") {
      if (uri === "") continue
      const cover: Record<string, unknown> | null = record(data.coverArt)
      const publisher: Record<string, unknown> | null = record(data.publisher)
      items.push({
        kind: "podcast",
        uri,
        name: str(data.name),
        subtitle: publisher !== null ? str(publisher.name) : "",
        imageUrl: cover !== null ? imageUrlFromSources(cover.sources) : "",
        accentHex: cover !== null ? extractedColorHex(cover) : "",
        count: 0,
        pinned,
      })
    }
  }
  return { total: num(page.totalCount) || items.length, items }
}

export async function fetchLikedTracks(session: SpotifySession, offset: number = 0, limit: number = 50): Promise<SearchPage> {
  const raw = await pathfinderQuery(session, "fetchLibraryTracks", { offset, limit })
  const page: Record<string, unknown> | null = record(record(record(record(raw)?.me)?.library)?.tracks)
  if (page === null) return { kind: "track", total: 0, offset, items: [] }
  const items: SearchItem[] = []
  for (const entry of arrayOf(page.items)) {
    const row: Record<string, unknown> | null = record(entry)
    const wrapper: Record<string, unknown> | null = row !== null ? record(row.track) : null
    const payload: Record<string, unknown> | null = wrapper !== null ? record(wrapper.data) : null
    if (wrapper === null || payload === null) continue
    const item: SearchItem | null = itemFromPayload("track", payload, str(wrapper._uri))
    if (item !== null) items.push(item)
  }
  const total: number = typeof page.totalCount === "number" ? page.totalCount : offset + items.length
  return { kind: "track", total, offset, items }
}
