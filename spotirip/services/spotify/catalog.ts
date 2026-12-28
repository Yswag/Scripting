import type { Bytes } from "./crypto"
import { decodeAlbum, decodeArtistFull, decodeAudioFilesExtension, decodeEpisode, decodeTrack } from "./proto/metadata"
import type { AlbumInfo, ArtistInfoFull, EpisodeInfo, ExtendedAudioFileInfo, TrackInfo } from "./proto/metadata"
import { EXTENSION_ALBUM_V4, EXTENSION_ARTIST_V4, EXTENSION_AUDIO_FILES, EXTENSION_EPISODE_V4, EXTENSION_TRACK_V4 } from "./spclient"
import { parseSpotifyUri } from "./ids"
import { playlistContext, playlistContextPage, playlistIdFromPageUrl, playlistIdFromUri, playlistMetadata } from "./playlist"
import type { PlaylistContext, PlaylistContextPage, PlaylistInfo } from "./playlist"
import type { SpotifySession } from "./session"

export const INTERACTIVITY_INTERACTIVE: number = 1
export const INTERACTIVITY_DOWNLOAD: number = 2
export const CONTENT_TYPE_AUDIO_TRACK: number = 1
export const CONTENT_TYPE_AUDIO_EPISODE: number = 2

export interface ResolvedAudioStorage {
  result: number
  cdnUrls: string[]
  fileId: Bytes
}

export async function fetchTrack(session: SpotifySession, uri: string): Promise<TrackInfo> {
  return decodeTrack(await session.spclient.extendedMetadata(uri, EXTENSION_TRACK_V4))
}

export async function fetchAlbum(session: SpotifySession, uri: string): Promise<AlbumInfo> {
  return decodeAlbum(await session.spclient.extendedMetadata(uri, EXTENSION_ALBUM_V4))
}

export async function fetchArtist(session: SpotifySession, uri: string): Promise<ArtistInfoFull> {
  return decodeArtistFull(await session.spclient.extendedMetadata(uri, EXTENSION_ARTIST_V4))
}

export async function fetchEpisode(session: SpotifySession, uri: string): Promise<EpisodeInfo> {
  return decodeEpisode(await session.spclient.extendedMetadata(uri, EXTENSION_EPISODE_V4))
}

export async function fetchPlaylistContext(session: SpotifySession, uri: string): Promise<PlaylistContext> {
  const id: string = playlistIdFromUri(uri)
  return playlistContext(uri, id, await session.spclient.playlistContext(id))
}

export async function fetchPlaylistPage(session: SpotifySession, pageUrl: string): Promise<PlaylistContextPage> {
  const id: string = playlistIdFromPageUrl(pageUrl)
  return playlistContextPage(id, await session.spclient.playlistPage(pageUrl))
}

export async function fetchPlaylist(session: SpotifySession, uri: string): Promise<PlaylistInfo> {
  const id: string = playlistIdFromUri(uri)
  const context: PlaylistContext = playlistContext(uri, id, await session.spclient.playlistContext(id))
  const pages: PlaylistContextPage[] = []
  const tracks: string[] = []
  let page: PlaylistContextPage | undefined = context.pages[0]
  const seenPages: Set<string> = new Set<string>()
  while (page !== undefined) {
    pages.push(page)
    for (const track of page.tracks) tracks.push(track.uri)
    if (page.nextPageUrl === "") break
    if (seenPages.has(page.nextPageUrl)) throw new Error("playlist page loop detected: " + page.nextPageUrl)
    seenPages.add(page.nextPageUrl)
    page = playlistContextPage(playlistIdFromPageUrl(page.nextPageUrl), await session.spclient.playlistPage(page.nextPageUrl))
  }
  const metadata: Record<string, string> = context.metadata
  return {
    uri: context.uri,
    id,
    name: metadata.context_description ?? "",
    owner: metadata.context_owner ?? "",
    imageUrl: metadata.image_url ?? "",
    metadata,
    tracks,
    pages,
  }
}

export async function fetchAudioFiles(session: SpotifySession, uri: string): Promise<ExtendedAudioFileInfo[]> {
  return decodeAudioFilesExtension(await session.spclient.extendedMetadata(uri, EXTENSION_AUDIO_FILES))
}

export async function resolveAudioStorage(session: SpotifySession, fileId: Bytes, format: number): Promise<ResolvedAudioStorage> {
  return session.spclient.resolveStorageInteractive(fileId, format)
}

export interface AudioLicenseOptions {
  interactivity?: number
  contentType?: number
}
export async function requestAudioLicense(session: SpotifySession, fileId: Bytes, options: AudioLicenseOptions = {}): Promise<Bytes> {
  return session.spclient.playPlayLicense(
    fileId,
    options.interactivity ?? INTERACTIVITY_DOWNLOAD,
    options.contentType ?? CONTENT_TYPE_AUDIO_TRACK,
  )
}

export interface UserPlaylistInfo {
  uri: string
  id: string
  name: string
  owner: string
  imageUrl: string
}

export async function fetchUserPlaylists(session: SpotifySession): Promise<UserPlaylistInfo[]> {
  if (session.username === "") return []
  const list = await session.spclient.rootlist(session.username, 0, 200)
  const entries = list.contents !== null ? list.contents.items : []
  const ids: string[] = []
  const seen: Set<string> = new Set<string>()
  for (const entry of entries) {
    const parsed = parseSpotifyUri(entry.uri)
    if (parsed === null || parsed.type !== "playlist") continue
    if (seen.has(entry.uri)) continue
    seen.add(entry.uri)
    ids.push(entry.uri.slice("spotify:playlist:".length))
  }
  const result: Map<string, UserPlaylistInfo> = new Map<string, UserPlaylistInfo>()
  const queue: string[] = ids.slice()
  const run = async (): Promise<void> => {
    while (queue.length > 0) {
      const id: string = queue.shift() as string
      try {
        const content = await session.spclient.playlistContent("hm://playlist/v2/playlist/" + id + "?from=0&length=1")
        const meta: Record<string, string> = playlistMetadata(content)
        result.set(id, {
          uri: "spotify:playlist:" + id,
          id,
          name: meta.context_description ?? "",
          owner: meta.context_owner ?? "",
          imageUrl: meta.image_url ?? "",
        })
      } catch {}
    }
  }
  const running: Promise<void>[] = []
  for (let index = 0; index < Math.min(4, queue.length); index += 1) running.push(run())
  await Promise.all(running)
  const ordered: UserPlaylistInfo[] = []
  for (const id of ids) {
    const entry: UserPlaylistInfo | undefined = result.get(id)
    if (entry !== undefined) ordered.push(entry)
  }
  return ordered
}
