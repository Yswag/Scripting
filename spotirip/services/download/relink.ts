import { PlayPlayStatusError, canonicalTrackLink, fetchTrack, parseSpotifyUri, spotifyUri } from "../spotify"
import type { SpotifySession, TrackInfo } from "../spotify"

export const RELINK_DURATION_TOLERANCE: number = 2000
export const RELINK_HINT: string = "the track may have been re-listed under a new ID; open the track page on Spotify and use the link from there"
export const NO_CURRENT_TRACK_ID: string = "no current track ID for this recording"

export type RefusalKind = "all" | "requested" | "none"

export function normalizeTrackName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((part: string): boolean => part !== "")
    .join(" ")
}

export function trackISRC(track: TrackInfo): string {
  for (const entry of track.externalIds) {
    if (entry.type.toLowerCase() === "isrc") return entry.id
  }
  return ""
}

function trackArtists(track: TrackInfo): Set<string> {
  const artists: Set<string> = new Set<string>()
  for (const artist of track.artists) {
    const name: string = normalizeTrackName(artist.name)
    if (name !== "") artists.add(name)
  }
  return artists
}

export function sameRecording(source: TrackInfo | null | undefined, target: TrackInfo | null | undefined): boolean {
  if (source === null || source === undefined || target === null || target === undefined) return false
  const targetArtists: Set<string> = trackArtists(target)
  if (targetArtists.size === 0) return false
  const sourceArtists: Set<string> = trackArtists(source)
  for (const artist of targetArtists) {
    if (!sourceArtists.has(artist)) return false
  }
  if (Math.abs(source.duration - target.duration) > RELINK_DURATION_TOLERANCE) return false
  const sourceISRC: string = trackISRC(source)
  const targetISRC: string = trackISRC(target)
  if (sourceISRC !== "" && targetISRC !== "") return sourceISRC === targetISRC
  const name: string = normalizeTrackName(source.name)
  if (name === "") return false
  return name === normalizeTrackName(target.name)
}

export function refusedKind(error: unknown): RefusalKind {
  if (error instanceof PlayPlayStatusError) return error.statusCode === 403 ? "requested" : "none"
  if (!(error instanceof Error)) return "none"
  if (error.message.startsWith("Spotify refused the license for every available format")) return "all"
  if (error.message.startsWith("Spotify refused ") && error.message.includes(" for this track")) return "requested"
  return "none"
}

export function relinkTrigger(error: unknown, allowFallback: boolean): boolean {
  const kind: RefusalKind = refusedKind(error)
  if (kind === "all") return true
  if (kind === "requested") return !allowFallback
  return false
}

export function isRateLimitedError(error: unknown): boolean {
  if (error instanceof PlayPlayStatusError) return error.statusCode === 429
  if (error instanceof Error) return error.message.startsWith("Spotify is rate limiting this account")
  return false
}

export async function currentTrackLink(session: SpotifySession, source: TrackInfo, sourceUri: string): Promise<string> {
  const uri: string = source.canonicalUri
  if (uri === "") throw new Error(NO_CURRENT_TRACK_ID)
  const parsed = parseSpotifyUri(uri)
  if (parsed === null || parsed.type !== "track") throw new Error(NO_CURRENT_TRACK_ID)
  const targetUri: string = spotifyUri("track", parsed.gid)
  if (targetUri === sourceUri) throw new Error(NO_CURRENT_TRACK_ID)
  let target: TrackInfo
  try {
    target = await fetchTrack(session, targetUri)
  } catch {
    throw new Error(NO_CURRENT_TRACK_ID)
  }
  if (!sameRecording(source, target)) throw new Error(NO_CURRENT_TRACK_ID)
  const link: string = canonicalTrackLink(targetUri)
  if (link === "") throw new Error(NO_CURRENT_TRACK_ID)
  return link
}

export async function findCurrentTrackLink(session: SpotifySession, trackUri: string, source?: TrackInfo): Promise<string> {
  const track: TrackInfo = source ?? await fetchTrack(session, trackUri)
  return currentTrackLink(session, track, trackUri)
}
