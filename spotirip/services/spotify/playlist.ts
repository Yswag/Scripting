import { bytesToHex } from "./crypto"
import { base62ToGid } from "./ids"
import type { PlaylistItem, PlaylistListAttributes, SelectedListContent } from "./proto/playlist"

export const PLAYLIST_PAGE_SIZE: number = 50
export const PLAYLIST_PAGE_URL_PREFIX: string = "hm://playlist/v2/playlist/"

export interface PlaylistContextTrack {
  uri: string
  uid: string
  metadata: Record<string, string>
}

export interface PlaylistContextPage {
  tracks: PlaylistContextTrack[]
  nextPageUrl: string
}

export interface PlaylistContext {
  uri: string
  url: string
  metadata: Record<string, string>
  pages: PlaylistContextPage[]
}

export interface PlaylistInfo {
  uri: string
  id: string
  name: string
  owner: string
  imageUrl: string
  metadata: Record<string, string>
  tracks: string[]
  pages: PlaylistContextPage[]
}

export function playlistPageUrl(playlistId: string, from: number): string {
  return PLAYLIST_PAGE_URL_PREFIX + playlistId + "?from=" + from + "&length=" + PLAYLIST_PAGE_SIZE
}

export function isPlaylistPageUrl(pageUrl: string): boolean {
  return pageUrl.startsWith(PLAYLIST_PAGE_URL_PREFIX)
}

export function playlistIdFromPageUrl(pageUrl: string): string {
  if (!isPlaylistPageUrl(pageUrl)) throw new Error("invalid playlist page url " + pageUrl)
  const rest: string = pageUrl.slice(PLAYLIST_PAGE_URL_PREFIX.length)
  const query: number = rest.indexOf("?")
  const id: string = query >= 0 ? rest.slice(0, query) : rest
  try {
    base62ToGid(id)
  } catch {
    throw new Error("invalid playlist page url " + pageUrl)
  }
  return id
}

export function playlistIdFromUri(uri: string): string {
  const parts: string[] = uri.split(":")
  if (parts.length !== 3 || parts[0] !== "spotify" || parts[1] !== "playlist") throw new Error("invalid playlist uri: " + uri)
  try {
    base62ToGid(parts[2])
  } catch {
    throw new Error("invalid playlist uri: " + uri)
  }
  return parts[2]
}

export function playlistMetadata(list: SelectedListContent): Record<string, string> {
  const attrs: PlaylistListAttributes | null = list.attributes
  const metadata: Record<string, string> = {
    context_description: attrs !== null ? attrs.name : "",
    context_owner: list.ownerUsername,
    "playlist.revision": bytesToHex(list.revision),
  }
  if (attrs !== null && attrs.description !== "") metadata.context_long_description = attrs.description
  if (attrs !== null && attrs.format !== "") metadata.format_list_type = attrs.format
  if (attrs !== null && attrs.picture.length > 0) metadata.image_url = "https://u.scdn.co/images/pl/default/" + bytesToHex(attrs.picture)
  if (attrs !== null) {
    for (const attr of attrs.formatAttributes) metadata[attr.key] = attr.value
  }
  return metadata
}

export function playlistContextPage(playlistId: string, list: SelectedListContent): PlaylistContextPage {
  const owner: string = list.ownerUsername
  const items: PlaylistItem[] = list.contents !== null ? list.contents.items : []
  const tracks: PlaylistContextTrack[] = []
  for (const item of items) {
    const attrs = item.attributes
    const uid: string = attrs !== null ? bytesToHex(attrs.itemId) : ""
    let addedBy: string = attrs !== null ? attrs.addedBy : ""
    if (addedBy === "") addedBy = owner
    const metadata: Record<string, string> = {
      added_by_username: addedBy,
      highlight_id: uid,
    }
    if (attrs !== null && attrs.timestamp !== null) metadata.added_at = String(attrs.timestamp)
    if (attrs !== null) {
      for (const attr of attrs.formatAttributes) metadata[attr.key] = attr.value
    }
    tracks.push({ uri: item.uri, uid, metadata })
  }
  const page: PlaylistContextPage = { tracks, nextPageUrl: "" }
  if (list.contents !== null && list.contents.truncated && items.length > 0) {
    page.nextPageUrl = playlistPageUrl(playlistId, list.contents.pos + items.length)
  }
  return page
}

export function playlistContext(uri: string, playlistId: string, list: SelectedListContent): PlaylistContext {
  return {
    uri,
    url: "context://" + uri,
    metadata: playlistMetadata(list),
    pages: [playlistContextPage(playlistId, list)],
  }
}
