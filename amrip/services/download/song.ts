import type { AbortSignal } from "scripting"
import { throwIfAborted } from "../async"
import { encodeUtf8, toBase64, type Bytes } from "../encoding"
import type { StoreClient, StorePlayback } from "../apple/store"
import { buildChallenge, unwrapCkcKey } from "../drm/fairplay"
import { resolveTrackStream, type HlsPart } from "../hls"
import { fetchBytes } from "../http"
import { openM4aAssembler } from "../mp4"
import type { PlistValue } from "../plist"
import { coverFromPlayback } from "./cover"
import { withDestination, type Destination } from "./destination"
import { lyricsLoader, saveLyricsSidecar, type LyricsLoader } from "./sidecar"
import { storeAssetMetadata, tagsFromStoreMetadata } from "./track-tags"
import { settle, type DownloadContext, type DownloadOptions, type DownloadResult, type DownloadWarning, type LyricsFileResult } from "./types"

const DEFAULT_CERT_URL = "https://s.mzstatic.com/skdtool_2021_certbundle.bin"
const DEFAULT_FPS_URL = "https://play.itunes.apple.com/WebObjects/MZPlay.woa/music/fps"
const PREFETCH = 4

function fetchPart(part: HlsPart, signal?: AbortSignal): Promise<Bytes> {
  const { start, end } = part
  const ranged = start !== undefined && end !== undefined
  return fetchBytes(part.url, {
    headers: ranged ? { Range: `bytes=${start}-${end}` } : {},
    timeout: 60,
    expectedLength: ranged ? end - start + 1 : undefined,
    signal,
  })
}

function prefetcher(parts: HlsPart[], window: number, signal?: AbortSignal): (index: number) => Promise<Bytes> {
  const started: Array<Promise<Bytes>> = []
  const start = (index: number): void => {
    if (index >= parts.length || started[index] !== undefined) return
    const promise = fetchPart(parts[index], signal)
    promise.catch(() => {})
    started[index] = promise
  }
  for (let index = 0; index < window; index += 1) start(index)
  return (index: number): Promise<Bytes> => {
    start(index)
    start(index + window)
    return started[index]
  }
}

function stringField(song: { [key: string]: PlistValue }, key: string): string | undefined {
  const value = song[key]
  return typeof value === "string" && value !== "" ? value : undefined
}

async function fetchContentKey(store: StoreClient, playback: StorePlayback, keyUri: string, trackId: string, signal?: AbortSignal): Promise<Bytes> {
  const certUrl = stringField(playback.song, "hls-key-cert-url") ?? DEFAULT_CERT_URL
  const cert = await fetchBytes(certUrl, { signal })
  const challenge = buildChallenge(cert, keyUri, trackId)
  const fpsUrl = stringField(playback.song, "hls-key-server-url") ?? DEFAULT_FPS_URL
  const reply = await store.request(fpsUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: encodeUtf8(JSON.stringify({
      guid: playback.guid,
      offline: "true",
      adamId: trackId,
      spc: toBase64(challenge.data),
      keyUri,
    })),
    signal,
  })
  if (reply.status !== 200) throw new Error(`download: fps HTTP ${reply.status}`)
  const parsed = JSON.parse(reply.text) as { ckc?: unknown }
  if (typeof parsed.ckc !== "string" || parsed.ckc === "") throw new Error("download: fps reply has no ckc")
  return unwrapCkcKey(parsed.ckc, {
    r1: challenge.r1,
    antiReplaySeed: challenge.antiReplaySeed,
    sk: challenge.sessionKey,
  }).key
}

function lyricsFileFor(mediaPath: string, options: DownloadOptions, load: LyricsLoader): Promise<LyricsFileResult | null> {
  const format = options.lyricsFile === undefined ? "lrc" : options.lyricsFile
  if (format === null) return Promise.resolve(null)
  return saveLyricsSidecar(mediaPath, format, load, options.overwrite === true, options.signal)
}

export async function downloadCatalogSong(ctx: DownloadContext, trackId: string, options: DownloadOptions): Promise<DownloadResult> {
  const { signal } = options
  const playback = await ctx.store.playback(trackId, signal)
  const { masterUrl } = playback
  if (masterUrl === null) throw new Error("download: playback has no HLS playlist URL")
  const metadata = storeAssetMetadata(playback.song)
  if (metadata === null) throw new Error("download: playback has no tag metadata")
  const tags = tagsFromStoreMetadata(metadata)
  return withDestination(
    { base: ctx.paths.mediaPath(tags, ".m4a"), titleId: tags.titleId, unidentified: "same", signal },
    destination => saveSong(ctx, { trackId, playback, masterUrl, metadata }, destination, options),
  )
}

interface SongSource {
  trackId: string
  playback: StorePlayback
  masterUrl: string
  metadata: { [key: string]: PlistValue }
}

async function saveSong(ctx: DownloadContext, source: SongSource, destination: Destination, options: DownloadOptions): Promise<DownloadResult> {
  const { store, amp, runtime } = ctx
  const { trackId, playback, masterUrl, metadata } = source
  const { signal } = options
  const report = options.onProgress ?? (() => {})
  const outputPath = destination.path
  const loadLyrics = lyricsLoader(amp, trackId, signal)
  if (options.overwrite !== true && destination.exists) {
    const lyricsFile = await lyricsFileFor(outputPath, options, loadLyrics)
    return { status: "skipped", reason: "exists", path: outputPath, message: "file already exists", lyricsFile }
  }
  const coverTask = coverFromPlayback(playback.song, signal)
  coverTask.catch(() => {})
  const embeddedFormat = options.embeddedLyrics === undefined ? "text" : options.embeddedLyrics
  const lyricsTask = embeddedFormat === null ? Promise.resolve(null) : loadLyrics(embeddedFormat)
  lyricsTask.catch(() => {})
  const streamTask = resolveTrackStream(masterUrl, options.quality ?? "lossless", signal)
  const keyTask = streamTask.then(stream => {
    if (stream.keyUri === null) throw new Error("download: stream has no track key URI")
    return fetchContentKey(store, playback, stream.keyUri, trackId, signal)
  })
  keyTask.catch(() => {})
  const partsTask = streamTask.then(stream => ({ stream, nextPart: prefetcher(stream.parts, PREFETCH, signal) }))
  partsTask.catch(() => {})
  const assembler = await openM4aAssembler(outputPath, { runtime, key: keyTask, signal })
  try {
    const { stream, nextPart } = await partsTask
    for (let index = 0; index < stream.parts.length; index += 1) {
      throwIfAborted(signal)
      await assembler.append(await nextPart(index))
      report({ phase: "stream", completed: index + 1, total: stream.parts.length })
    }
    const warnings: DownloadWarning[] = []
    const tags = tagsFromStoreMetadata(metadata, await settle(coverTask, "cover", warnings, signal))
    const lyrics = await settle(lyricsTask, "lyrics", warnings, signal)
    if (lyrics && embeddedFormat !== null) tags.lyrics = lyrics.render(embeddedFormat, { embedded: true })
    const assembled = await assembler.finish(tags, (copied: number, total: number) => report({ phase: "finalize", completed: copied, total }))
    const lyricsFile = await lyricsFileFor(assembled.path, options, loadLyrics)
    return { status: "done", path: assembled.path, size: assembled.size, warnings, lyricsFile }
  } catch (error) {
    await assembler.abort()
    throw error
  }
}
