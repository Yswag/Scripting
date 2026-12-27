import type { AbortSignal } from "scripting"
import type { Artwork, BrowseItem, BrowsePage, BrowseShelf, Catalog, HomeSectionId, MediaRef } from "../../services/catalog"
import { isDownloadable } from "../shared/queue"
import { albumRouteOf, type Route } from "../shared/route"

const FULL_SHELF = 15

export interface HomeGroup {
  id: HomeSectionId
  shelves: BrowseShelf[]
}

export interface SleeveContent {
  title: string
  artist: string | null
  artwork: Artwork | null
  route: Route | null
  media: MediaRef | null
}

export function sleeveOf(item: BrowseItem): SleeveContent | null {
  if (item.kind === "artist") return { title: item.artist.name, artist: null, artwork: item.artist.artwork, route: { kind: "artist", artist: item.artist }, media: null }
  if (item.kind === "collection") {
    const ref = item.collection
    return { title: ref.title, artist: ref.artist, artwork: ref.artwork, route: { kind: "collection", ref }, media: null }
  }
  const media = item.media
  if (!isDownloadable(media)) return null
  return { title: media.title, artist: media.artist, artwork: media.artwork, route: albumRouteOf(media), media }
}

function playable(page: BrowsePage): BrowsePage {
  return { items: page.items.filter(item => sleeveOf(item) !== null), next: page.next }
}

function playableShelf(shelf: BrowseShelf): BrowseShelf {
  return {
    ...shelf,
    first: playable(shelf.first),
    loadPage: async (cursor: string | null, signal?: AbortSignal) => playable(await shelf.loadPage(cursor, signal)),
  }
}

function leadingGroupIsSettled(settled: Array<HomeGroup | null>): boolean {
  for (const group of settled) {
    if (group === null) return false
    if (group.shelves.length > 0) return true
  }
  return false
}

export async function loadHome(catalog: Catalog, signal: AbortSignal, publish: (groups: HomeGroup[]) => void = () => {}): Promise<HomeGroup[]> {
  const sections = catalog.home()
  const settled: Array<HomeGroup | null> = sections.map(() => null)
  const present = (): HomeGroup[] => settled.filter((group): group is HomeGroup => group !== null && group.shelves.length > 0)
  const settle = (index: number, shelves: BrowseShelf[]): void => {
    settled[index] = { id: sections[index].id, shelves }
    if (settled.includes(null) && leadingGroupIsSettled(settled)) publish(present())
  }
  const results = await Promise.allSettled(sections.map(async (section, index) => {
    try {
      const shelves = await section.load(signal)
      settle(index, shelves.map(playableShelf).filter(shelf => shelf.first.items.length > 0))
    } catch (error) {
      settle(index, [])
      throw error
    }
  }))
  const groups = present()
  if (groups.length > 0) return groups
  const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected")
  throw failure?.reason ?? new Error("catalog: discovery is unavailable in this storefront")
}

export function defaultShelf(groups: HomeGroup[]): BrowseShelf {
  const shelves = groups.flatMap(group => group.shelves)
  const isNewAlbums = (shelf: BrowseShelf): boolean =>
    shelf.first.items.length >= FULL_SHELF && shelf.first.items.every(item => item.kind === "collection" && item.collection.type === "album")
  return shelves.find(isNewAlbums) ?? shelves[0]
}
