import type { ArtistRef, CollectionRef, MediaRef, SearchGroupId } from "../../services/catalog"

export type LibraryKind = "library-playlists" | "library-albums" | "library-songs"

export type Route =
  | { kind: "collection"; ref: CollectionRef; focus?: string }
  | { kind: "artist"; artist: ArtistRef }
  | { kind: "search"; term: string; group: SearchGroupId }
  | { kind: "library"; category: LibraryKind }
  | { kind: "settings" }
  | { kind: "region" }
  | { kind: "language" }

export type OpenRoute = (route: Route) => void

export function albumRouteOf(media: MediaRef): Route | null {
  const album = media.album
  if (album === null) return null
  return {
    kind: "collection",
    ref: { type: "album", id: album.id, library: false, storefront: album.storefront, title: album.title, artist: media.artist, artwork: media.artwork },
    focus: media.catalogId ?? media.id,
  }
}

export function encodeRoute(route: Route, depth: number): string {
  return JSON.stringify({ depth, route })
}

export function decodeRoute(key: string): Route {
  return JSON.parse(key).route as Route
}
