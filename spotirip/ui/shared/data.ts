import {
  CHARTS,
  fetchPlaylistSummary,
  fetchShowEpisodes,
  fetchUserLibrary,
  fetchUserPlaylists,
  fetchUserProfile,
} from "../../services/spotify"
import type {
  EpisodeItem,
  EpisodePage,
  LibraryItem,
  PlaylistSummary,
  SpotifySession,
  UserPlaylistInfo,
  UserProfile,
} from "../../services/spotify"
import type { AppController } from "../app/controller"

export interface LibrarySnapshot {
  profile: UserProfile | null
  items: LibraryItem[]
}

const LATEST_SHOWS: number = 20
const LATEST_PER_SHOW: number = 3
const LATEST_EPISODES: number = 12
const LATEST_TTL_MS: number = 30 * 60 * 1000

const chartCache: Map<string, PlaylistSummary> = new Map<string, PlaylistSummary>()
let chartInflight: Promise<Record<string, PlaylistSummary>> | null = null

let libraryOwner: string = ""
let libraryCache: LibrarySnapshot | null = null
let libraryInflight: Promise<LibrarySnapshot> | null = null
let episodeCache: { owner: string; loadedAt: number; items: EpisodeItem[] } | null = null

export function cachedCharts(): Record<string, PlaylistSummary> {
  const record: Record<string, PlaylistSummary> = {}
  for (const [uri, summary] of chartCache) record[uri] = summary
  return record
}

export async function loadChartSummaries(app: AppController, force: boolean = false): Promise<Record<string, PlaylistSummary>> {
  if (!force && chartCache.size >= CHARTS.length) return cachedCharts()
  if (!force && chartInflight !== null) return chartInflight
  const run = async (): Promise<Record<string, PlaylistSummary>> => {
    const session: SpotifySession = await app.session()
    await Promise.all(
      CHARTS.map(async (chart): Promise<void> => {
        if (!force && chartCache.has(chart.uri)) return
        try {
          const summary: PlaylistSummary = await fetchPlaylistSummary(session, chart.uri)
          chartCache.set(chart.uri, summary)
        } catch {}
      }),
    )
    return cachedCharts()
  }
  const promise: Promise<Record<string, PlaylistSummary>> = run().finally((): void => {
    if (chartInflight === promise) chartInflight = null
  })
  chartInflight = promise
  return promise
}

export function cachedLibrary(username: string): LibrarySnapshot | null {
  if (username === "" || username !== libraryOwner) return null
  return libraryCache
}

export function clearLibraryCache(): void {
  libraryOwner = ""
  libraryCache = null
  libraryInflight = null
  episodeCache = null
}

export function mergeLatestEpisodes(shows: EpisodeItem[][]): EpisodeItem[] {
  const newestFirst = (left: EpisodeItem, right: EpisodeItem): number => right.publishedAt - left.publishedAt
  return shows
    .flatMap((episodes: EpisodeItem[]): EpisodeItem[] => episodes.slice().sort(newestFirst).slice(0, LATEST_PER_SHOW))
    .sort(newestFirst)
    .slice(0, LATEST_EPISODES)
}

export function cachedLatestEpisodes(username: string): EpisodeItem[] {
  return episodeCache !== null && username !== "" && episodeCache.owner === username ? episodeCache.items : []
}

export async function loadLatestEpisodes(app: AppController, force: boolean = false): Promise<EpisodeItem[]> {
  const owner: string = app.state().username
  const fresh: boolean = episodeCache !== null && episodeCache.owner === owner && Date.now() - episodeCache.loadedAt < LATEST_TTL_MS
  if (!force && fresh) return cachedLatestEpisodes(owner)
  const library: LibrarySnapshot = await loadUserLibrary(app, false)
  const shows: LibraryItem[] = library.items.filter((entry: LibraryItem): boolean => entry.kind === "podcast").slice(0, LATEST_SHOWS)
  const session: SpotifySession = await app.session()
  const results: PromiseSettledResult<EpisodePage>[] = await Promise.allSettled(
    shows.map((show: LibraryItem): Promise<EpisodePage> => fetchShowEpisodes(session, show.uri, 0, LATEST_PER_SHOW)),
  )
  const pages: EpisodeItem[][] = results.flatMap((result: PromiseSettledResult<EpisodePage>): EpisodeItem[][] =>
    result.status === "fulfilled" ? [result.value.items] : [])
  if (shows.length > 0 && pages.length === 0) throw new Error("無法載入最新單集")
  const items: EpisodeItem[] = mergeLatestEpisodes(pages)
  if (app.state().username === owner && cachedLibrary(owner) !== null) episodeCache = { owner, loadedAt: Date.now(), items }
  return items
}

function fallbackLibraryItems(playlists: UserPlaylistInfo[]): LibraryItem[] {
  return playlists.map((entry: UserPlaylistInfo): LibraryItem => ({
    kind: "playlist",
    uri: entry.uri,
    name: entry.name,
    subtitle: entry.owner,
    imageUrl: entry.imageUrl,
    accentHex: "",
    count: 0,
    pinned: false,
  }))
}

export async function loadUserLibrary(app: AppController, force: boolean = false): Promise<LibrarySnapshot> {
  const currentUser: string = app.state().username
  if (!app.state().signedIn || currentUser === "") {
    clearLibraryCache()
    return { profile: null, items: [] }
  }
  if (!force && libraryCache !== null && libraryOwner === currentUser) return libraryCache
  if (!force && libraryInflight !== null && libraryOwner === currentUser) return libraryInflight
  libraryOwner = currentUser
  const run = async (): Promise<LibrarySnapshot> => {
    const session: SpotifySession | null = await app.userSession()
    if (session === null) return { profile: null, items: [] }
    const [profileResult, libraryResult] = await Promise.allSettled([
      fetchUserProfile(session),
      fetchUserLibrary(session, 0, 100),
    ])
    const profile: UserProfile | null = profileResult.status === "fulfilled"
      ? profileResult.value
      : { username: session.username, name: session.username, uri: "", avatarUrl: "", avatarColor: "" }
    let items: LibraryItem[] = []
    let fullLibrary: boolean = false
    if (libraryResult.status === "fulfilled") {
      items = libraryResult.value.items
      fullLibrary = true
    } else {
      const playlists: UserPlaylistInfo[] = await fetchUserPlaylists(session)
      items = fallbackLibraryItems(playlists)
    }
    const snapshot: LibrarySnapshot = { profile, items }
    if (fullLibrary && libraryOwner === currentUser) libraryCache = snapshot
    return snapshot
  }
  const promise: Promise<LibrarySnapshot> = run().finally((): void => {
    if (libraryInflight === promise) libraryInflight = null
  })
  libraryInflight = promise
  return promise
}
