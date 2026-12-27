import type { AbortSignal } from "scripting"
import type { AmpReader, AmpQuery } from "../apple/amp"
import { browseItems, text, type BrowseCategory, type BrowseItem, type BrowsePage } from "./refs"

export interface BrowseShelf extends BrowseCategory {
  first: BrowsePage
}

export type HomeSectionId = "new" | "recommended" | "charts"

export interface HomeSection {
  id: HomeSectionId
  load(signal?: AbortSignal): Promise<BrowseShelf[]>
}

export type SearchGroupId = "song" | "album" | "artist" | "playlist"

export interface SearchGroup extends BrowseShelf {
  id: SearchGroupId
}

export interface SearchResult {
  top: BrowseItem[]
  groups: SearchGroup[]
}

const SEARCH_TYPES = "songs,albums,artists,playlists"
const SEARCH_GROUPS: SearchGroupId[] = ["song", "album", "artist", "playlist"]
const SEARCH_QUERY: AmpQuery = { with: "serverBubbles", limit: 20 }
const CHART_TYPES = ["songs", "albums", "playlists"]
const CHART_LIMIT = 50

type GroupReader = (json: any) => any

function pageOfGroup(group: any): BrowsePage {
  return {
    items: Array.isArray(group?.data) ? browseItems(group.data, null) : [],
    next: text(group?.next),
  }
}

function shelfOf(amp: AmpReader, id: string, title: string, group: any, read: GroupReader, pageQuery: AmpQuery = {}): BrowseShelf | null {
  const first = pageOfGroup(group)
  if (first.items.length === 0) return null
  return {
    id,
    title,
    first,
    loadPage: async (cursor: string | null, signal?: AbortSignal): Promise<BrowsePage> => {
      if (cursor === null) return first
      const json = await amp.get(cursor, pageQuery, signal)
      if (json === null) throw new Error("catalog: shelf page not found")
      const page = pageOfGroup(read(json))
      if (page.next === cursor) throw new Error("catalog: repeated pagination cursor")
      return page
    },
  }
}

function present(shelves: Array<BrowseShelf | null>): BrowseShelf[] {
  return shelves.filter((shelf): shelf is BrowseShelf => shelf !== null)
}

async function required(amp: AmpReader, path: string, query: AmpQuery, signal?: AbortSignal): Promise<any> {
  const json = await amp.get(path, query, signal)
  if (json === null) throw new Error("catalog: discovery is unavailable in this storefront")
  return json
}

export async function searchCatalog(amp: AmpReader, storefront: string, term: string, signal?: AbortSignal): Promise<SearchResult> {
  const json = await required(amp, `/v1/catalog/${storefront}/search`, { ...SEARCH_QUERY, term, types: SEARCH_TYPES }, signal)
  const groups = SEARCH_GROUPS.flatMap((id): SearchGroup[] => {
    const group = json.results?.[id]
    const shelf = shelfOf(amp, id, text(group?.name) ?? id, group, page => page.results?.[id], SEARCH_QUERY)
    return shelf === null ? [] : [{ ...shelf, id }]
  })
  return { top: pageOfGroup(json.results?.top).items, groups }
}

async function loadNew(amp: AmpReader, storefront: string, signal?: AbortSignal): Promise<BrowseShelf[]> {
  const json = await required(amp, `/v1/editorial/${storefront}/groupings`, { platform: "web", name: "music" }, signal)
  const children: any = json.data?.[0]?.relationships?.tabs?.data?.[0]?.relationships?.children?.data
  if (!Array.isArray(children)) throw new Error("catalog: invalid editorial response")
  return present(children.map((child: any) => {
    const title = text(child?.attributes?.name)
    return title === null ? null : shelfOf(amp, String(child.id), title, child.relationships?.contents, page => page)
  }))
}

async function loadRecommended(amp: AmpReader, storefront: string, signal?: AbortSignal): Promise<BrowseShelf[]> {
  if (storefront !== await amp.storefront()) return []
  const json = await required(amp, "/v1/me/recommendations", {}, signal)
  if (!Array.isArray(json.data)) throw new Error("catalog: invalid recommendations response")
  return present(json.data.map((item: any) => {
    const title = text(item?.attributes?.title?.stringForDisplay)
    return title === null ? null : shelfOf(amp, String(item.id), title, item.relationships?.contents, page => page)
  }))
}

async function loadCharts(amp: AmpReader, storefront: string, signal?: AbortSignal): Promise<BrowseShelf[]> {
  const json = await required(amp, `/v1/catalog/${storefront}/charts`, { types: CHART_TYPES.join(","), limit: CHART_LIMIT }, signal)
  return present(CHART_TYPES.map(type => {
    const chart: any = json.results?.[type]?.[0]
    return shelfOf(amp, type, text(chart?.name) ?? type, chart, page => page.results?.[type]?.[0])
  }))
}

export function homeSections(amp: AmpReader, storefront: () => Promise<string>): HomeSection[] {
  return [
    { id: "new", load: async signal => loadNew(amp, await storefront(), signal) },
    { id: "recommended", load: async signal => loadRecommended(amp, await storefront(), signal) },
    { id: "charts", load: async signal => loadCharts(amp, await storefront(), signal) },
  ]
}
