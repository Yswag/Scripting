import { Path } from "scripting"
import type { AbortSignal } from "scripting"
import {
  base62ToGid,
  canonicalTrackLink,
  fetchAlbum,
  fetchArtist,
  fetchPlaylistContext,
  fetchPlaylistPage,
  splitSpotifyLink,
  spotifyUri,
} from "../spotify"
import type { AlbumInfo, ArtistInfoFull, Bytes, PlaylistContext, PlaylistContextPage, SpotifySession, TrackInfo } from "../spotify"
import { readMp4Tags, readOggVorbisTag } from "../media"
import type { AudioQuality } from "./candidates"
import { downloadEpisode } from "./episode"
import { abortError } from "./http"
import { formatWait, waitForPacing, type PacingOptions } from "./pacing"
import type { DuplicateMode } from "./paths"
import { savePlaylist, type PlaylistOutputInfo, type SavedPlaylist } from "./playlist-output"
import { RELINK_HINT, findCurrentTrackLink, isRateLimitedError, relinkTrigger } from "./relink"
import { downloadTrack } from "./track"
import type { DownloadProgress, DownloadTrackOptions, DownloadTrackResult } from "./track"

export const NOT_STARTED_ERROR: string = "not started"
export const RATE_LIMITED_MESSAGE: string = "Spotify is rate limiting this account"

export interface ResolvedLinks {
  links: string[]
  playlist: PlaylistOutputInfo | null
}

export interface BatchTrackResult {
  link: string
  path?: string
  skipped?: boolean
  error?: string
  format?: number
  bitrate?: number
  bytes?: number
}

export interface BatchPlaylistResult {
  path: string
  written: number
  coverPath?: string
}

export interface DownloadTracksResult {
  results: BatchTrackResult[]
  playlist?: BatchPlaylistResult
  rateLimited: boolean
  succeeded: number
  notStarted: number
  failures: string[]
}

export interface DownloadTracksOptions {
  outputDirectory: string
  template?: string
  quality?: AudioQuality
  onDuplicate?: DuplicateMode
  concurrency?: number
  limit?: number
  pacing?: PacingOptions | (() => PacingOptions)
  signal?: AbortSignal
  onProgress?: (link: string, progress: DownloadProgress) => void
  onNotice?: (message: string) => void
}

interface JobOutcome {
  ok: boolean
  result?: DownloadTrackResult
  error?: unknown
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function signalAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

export function trackLink(track: TrackInfo): string {
  if (track.canonicalUri !== "") return track.canonicalUri
  if (track.gid.length === 16) return spotifyUri("track", track.gid)
  return ""
}

function vorbisCommentValue(bytes: Bytes, key: string): string | null {
  if (bytes.length < 8) return null
  const view: DataView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const vendorLength: number = view.getUint32(0, true)
  let offset: number = 4 + vendorLength
  if (offset + 4 > bytes.length) return null
  const count: number = view.getUint32(offset, true)
  offset += 4
  const decoder = new TextDecoder()
  for (let index = 0; index < count; index += 1) {
    if (offset + 4 > bytes.length) return null
    const length: number = view.getUint32(offset, true)
    offset += 4
    if (offset + length > bytes.length) return null
    const text: string = decoder.decode(bytes.subarray(offset, offset + length))
    offset += length
    const equals: number = text.indexOf("=")
    if (equals <= 0) continue
    if (text.slice(0, equals).toUpperCase() === key) return text.slice(equals + 1)
  }
  return null
}

function readFlacTag(path: string, key: string): string {
  let entity: FileEntity | null = null
  try {
    entity = FileEntity.openForReading(path)
    const magic = entity.read(4).toUint8Array()
    if (magic === null || magic.length < 4) return ""
    if (magic[0] !== 0x66 || magic[1] !== 0x4c || magic[2] !== 0x61 || magic[3] !== 0x43) return ""
    let offset: number = 4
    while (true) {
      if (!entity.seek(offset)) return ""
      const header = entity.read(4).toUint8Array()
      if (header === null || header.length < 4) return ""
      const last: boolean = (header[0] & 0x80) !== 0
      const type: number = header[0] & 0x7f
      const length: number = (header[1] << 16) | (header[2] << 8) | header[3]
      const start: number = offset + 4
      if (type === 4) {
        if (length > 16 * 1024 * 1024) return ""
        if (!entity.seek(start)) return ""
        const data = entity.read(length).toUint8Array()
        if (data === null || data.length < length) return ""
        const value: string | null = vorbisCommentValue(new Uint8Array(data), key.toUpperCase())
        return value === null ? "" : value
      }
      if (last) return ""
      offset = start + length
    }
  } catch {
    return ""
  } finally {
    if (entity !== null) entity.close()
  }
}

function readMp4SpotifyUrl(path: string): string {
  try {
    return readMp4Tags(path).spotifyUrl ?? ""
  } catch {
    return ""
  }
}

export function buildDuplicateIndex(outputDirectory: string): Map<string, string> {
  const index: Map<string, string> = new Map<string, string>()
  if (!FileManager.existsSync(outputDirectory) || !FileManager.isDirectorySync(outputDirectory)) return index
  const entries: string[] = FileManager.readDirectorySync(outputDirectory, true)
  for (const relative of entries) {
    const path: string = Path.join(outputDirectory, relative)
    let stat
    try {
      stat = FileManager.statSync(path)
    } catch {
      continue
    }
    if (stat.type.includes("Directory")) continue
    const lower: string = relative.toLowerCase()
    if (lower.endsWith(".part")) continue
    let raw: string
    if (lower.endsWith(".flac")) raw = readFlacTag(path, "SPOTIFY_URL")
    else if (lower.endsWith(".ogg")) raw = readOggVorbisTag(path, "SPOTIFY_URL")
    else if (lower.endsWith(".m4a")) raw = readMp4SpotifyUrl(path)
    else continue
    const link: string = canonicalTrackLink(raw)
    if (link !== "") index.set(link, path)
  }
  return index
}

export function planLinks(links: string[], limit: number = 0): { queue: string[]; order: string[] } {
  const seen: Set<string> = new Set<string>()
  const queue: string[] = []
  const order: string[] = []
  for (const link of links) {
    const canonical: string = canonicalTrackLink(link)
    if (canonical === "") continue
    if (!seen.has(canonical)) {
      if (limit > 0 && queue.length >= limit) continue
      seen.add(canonical)
      queue.push(canonical)
    }
    order.push(canonical)
  }
  return { queue, order }
}

async function resolveEntry(session: SpotifySession, link: string): Promise<ResolvedLinks> {
  const parsed = splitSpotifyLink(link)
  if (parsed.kind === "track" || parsed.kind === "episode") {
    const canonical: string = canonicalTrackLink(link)
    if (canonical === "") throw new Error("a valid Spotify track or episode link is required")
    return { links: [canonical], playlist: null }
  }
  if (parsed.kind !== "album" && parsed.kind !== "artist" && parsed.kind !== "playlist") {
    throw new Error("a supported Spotify link is required")
  }
  if (parsed.kind === "album") {
    const id: string = parsed.id
    base62ToGid(id)
    let album: AlbumInfo
    try {
      album = await fetchAlbum(session, "spotify:album:" + id)
    } catch (error) {
      throw new Error("album metadata: " + messageOf(error))
    }
    const links: string[] = []
    for (const disc of album.discs) {
      for (const track of disc.tracks) links.push(trackLink(track))
    }
    return { links, playlist: null }
  }
  if (parsed.kind === "artist") {
    const id: string = parsed.id
    base62ToGid(id)
    let artist: ArtistInfoFull
    try {
      artist = await fetchArtist(session, "spotify:artist:" + id)
    } catch (error) {
      throw new Error("artist metadata: " + messageOf(error))
    }
    const links: string[] = []
    for (const track of artist.topTracks) links.push(trackLink(track))
    for (const group of [artist.albumGroup, artist.singleGroup, artist.compilationGroup, artist.appearsOnGroup]) {
      for (const albumGroup of group) {
        for (const album of albumGroup.albums) {
          for (const disc of album.discs) {
            for (const track of disc.tracks) links.push(trackLink(track))
          }
        }
      }
    }
    return { links, playlist: null }
  }
  const id: string = parsed.id
  base62ToGid(id)
  let context: PlaylistContext
  try {
    context = await fetchPlaylistContext(session, "spotify:playlist:" + id)
  } catch (error) {
    throw new Error("Playlist: " + messageOf(error))
  }
  if (context.pages.length === 0) throw new Error("playlist contains no track page")
  const metadata: Record<string, string> = context.metadata
  let name: string = metadata.context_description ?? ""
  if (name === "") name = id
  const owner: string = metadata.context_owner ?? ""
  if (owner !== "") name += " by " + owner
  const playlist: PlaylistOutputInfo = { name, imageUrl: metadata.image_url ?? "" }
  const links: string[] = []
  let page: PlaylistContextPage = context.pages[0]
  const seenPages: Set<string> = new Set<string>()
  while (true) {
    for (const track of page.tracks) links.push(track.uri)
    if (page.nextPageUrl === "") break
    if (seenPages.has(page.nextPageUrl)) throw new Error("playlist page loop detected: " + page.nextPageUrl)
    seenPages.add(page.nextPageUrl)
    try {
      page = await fetchPlaylistPage(session, page.nextPageUrl)
    } catch (error) {
      throw new Error("playlist page: " + messageOf(error))
    }
  }
  return { links, playlist }
}

export async function resolveLinks(session: SpotifySession, links: string[]): Promise<ResolvedLinks> {
  const resolved: string[] = []
  let playlist: PlaylistOutputInfo | null = null
  for (const link of links) {
    const entry: ResolvedLinks = await resolveEntry(session, link)
    resolved.push(...entry.links)
    if (entry.playlist !== null) playlist = entry.playlist
  }
  return { links: resolved, playlist }
}

function downloadOptionsFor(options: DownloadTracksOptions, notifyLink: string, reserved: Set<string>): DownloadTrackOptions {
  const downloadOptions: DownloadTrackOptions = { outputDirectory: options.outputDirectory, reservedPaths: reserved }
  if (options.template !== undefined) downloadOptions.template = options.template
  if (options.quality !== undefined) downloadOptions.quality = options.quality
  if (options.onDuplicate !== undefined) downloadOptions.onDuplicate = options.onDuplicate
  if (options.signal !== undefined) downloadOptions.signal = options.signal
  if (options.onProgress !== undefined) {
    downloadOptions.onProgress = (progress: DownloadProgress): void => { options.onProgress?.(notifyLink, progress) }
  }
  return downloadOptions
}

async function downloadLink(session: SpotifySession, link: string, options: DownloadTracksOptions, notifyLink: string, reserved: Set<string>): Promise<DownloadTrackResult> {
  const downloadOptions: DownloadTrackOptions = downloadOptionsFor(options, notifyLink, reserved)
  const parsed = splitSpotifyLink(link)
  if (parsed.kind === "episode") return downloadEpisode(session, link, downloadOptions)
  return downloadTrack(session, link, downloadOptions)
}

async function runJob(session: SpotifySession, link: string, options: DownloadTracksOptions, reserved: Set<string>): Promise<JobOutcome> {
  const quality: AudioQuality = options.quality ?? "best"
  const allowFallback: boolean = quality === "best"
  try {
    const result: DownloadTrackResult = await downloadLink(session, link, options, link, reserved)
    return { ok: true, result }
  } catch (error) {
    if (!relinkTrigger(error, allowFallback)) return { ok: false, error }
    const parsed = splitSpotifyLink(link)
    if (parsed.kind !== "track") return { ok: false, error }
    let currentLink: string
    try {
      currentLink = await findCurrentTrackLink(session, "spotify:track:" + parsed.id)
    } catch {
      return { ok: false, error: new Error(messageOf(error) + "; " + RELINK_HINT) }
    }
    options.onNotice?.("Spotify refused this track ID; retrying with the current ID " + currentLink)
    try {
      const result: DownloadTrackResult = await downloadLink(session, currentLink, options, link, reserved)
      return { ok: true, result }
    } catch (retryError) {
      return { ok: false, error: retryError }
    }
  }
}

export async function downloadTracks(session: SpotifySession, links: string[], options: DownloadTracksOptions): Promise<DownloadTracksResult> {
  if (options.signal?.aborted === true) throw abortError()
  const resolved: ResolvedLinks = await resolveLinks(session, links)
  const planned: { queue: string[]; order: string[] } = planLinks(resolved.links, options.limit ?? 0)
  if (planned.queue.length === 0) throw new Error("no tracks found to download")
  const outputDirectory: string = options.outputDirectory
  const mode: DuplicateMode = options.onDuplicate ?? "skip"
  const index: Map<string, string> = mode === "skip" ? buildDuplicateIndex(outputDirectory) : new Map<string, string>()
  const paths: Record<string, string> = {}
  const initial: Map<string, BatchTrackResult> = new Map<string, BatchTrackResult>()
  const pending: string[] = []
  for (const link of planned.queue) {
    const existing: string = index.get(link) ?? ""
    if (existing !== "") paths[link] = existing
    if (mode === "skip" && existing !== "") {
      initial.set(link, { link, path: existing, skipped: true })
      continue
    }
    pending.push(link)
  }

  const failures: string[] = []
  let rateLimited: boolean = false
  let playlistResult: BatchPlaylistResult | undefined
  const jobResults: Map<string, BatchTrackResult> = new Map<string, BatchTrackResult>()
  const reserved: Set<string> = new Set<string>()

  if (pending.length > 0) {
    const workers: number = options.concurrency === undefined ? 2 : options.concurrency
    if (!Number.isInteger(workers) || workers < 1 || workers > 3) throw new Error("concurrency must be between 1 and 3")
    const currentPacing = (): PacingOptions => typeof options.pacing === "function" ? options.pacing() : options.pacing ?? {}
    let started: number = 0
    let cursor: number = 0
    let pacingChain: Promise<void> = Promise.resolve()
    const nextPacing = (link: string): Promise<void> => {
      const index: number = started
      started += 1
      if (currentPacing().enabled === false) return Promise.resolve()
      const task: Promise<void> = pacingChain.then((): Promise<void> => {
        const pacing: PacingOptions = currentPacing()
        return waitForPacing(index, {
          ...pacing,
          signal: options.signal,
          onWait: (label: string, delayMs: number): void => {
            pacing.onWait?.(label, delayMs)
            options.onProgress?.(link, { stage: "wait", message: formatWait(delayMs) })
          },
        })
      })
      pacingChain = task.catch((): void => {})
      return task
    }
    const worker = async (): Promise<void> => {
      while (true) {
        if (cursor >= pending.length) return
        const link: string = pending[cursor]
        cursor += 1
        if (signalAborted(options.signal)) {
          jobResults.set(link, { link, error: "cancelled" })
          continue
        }
        if (rateLimited) {
          jobResults.set(link, { link, error: NOT_STARTED_ERROR })
          continue
        }
        try {
          await nextPacing(link)
        } catch (error) {
          jobResults.set(link, { link, error: signalAborted(options.signal) ? "cancelled" : messageOf(error) })
          continue
        }
        if (signalAborted(options.signal) || rateLimited) {
          jobResults.set(link, { link, error: signalAborted(options.signal) ? "cancelled" : NOT_STARTED_ERROR })
          continue
        }
        const outcome: JobOutcome = await runJob(session, link, options, reserved)
        if (outcome.ok && outcome.result !== undefined) {
          const result: DownloadTrackResult = outcome.result
          paths[link] = result.path
          jobResults.set(link, { link, path: result.path, skipped: result.skipped, format: result.format, bitrate: result.bitrate, bytes: result.bytes })
          continue
        }
        const message: string = messageOf(outcome.error)
        if (isRateLimitedError(outcome.error)) {
          rateLimited = true
          jobResults.set(link, { link, error: message })
          continue
        }
        if (rateLimited) {
          jobResults.set(link, { link, error: NOT_STARTED_ERROR })
          continue
        }
        jobResults.set(link, { link, error: message })
      }
    }
    const running: Promise<void>[] = []
    for (let index = 0; index < workers; index += 1) running.push(worker())
    await Promise.all(running)
  }

  const results: BatchTrackResult[] = []
  let succeeded: number = 0
  let notStarted: number = 0
  for (const link of planned.queue) {
    const preexisting: BatchTrackResult | undefined = initial.get(link)
    if (preexisting !== undefined) {
      results.push(preexisting)
      continue
    }
    const outcome: BatchTrackResult | undefined = jobResults.get(link)
    if (outcome === undefined) {
      results.push({ link, error: NOT_STARTED_ERROR })
      notStarted += 1
      continue
    }
    results.push(outcome)
    if (outcome.error === undefined) succeeded += 1
    else if (outcome.error === NOT_STARTED_ERROR) notStarted += 1
    else failures.push(link + ": " + outcome.error)
  }
  if (rateLimited) failures.push(RATE_LIMITED_MESSAGE + "; wait and run the command again, completed files are kept")

  if (resolved.playlist !== null) {
    try {
      const saved: SavedPlaylist = await savePlaylist(outputDirectory, resolved.playlist, planned.order, paths, { onWarning: options.onNotice })
      playlistResult = { path: saved.path, written: saved.written }
      if (saved.coverPath !== undefined) playlistResult.coverPath = saved.coverPath
    } catch (error) {
      failures.push("playlist file: " + messageOf(error))
    }
  }

  const result: DownloadTracksResult = {
    results,
    rateLimited,
    succeeded,
    notStarted,
    failures,
  }
  if (playlistResult !== undefined) result.playlist = playlistResult
  return result
}
