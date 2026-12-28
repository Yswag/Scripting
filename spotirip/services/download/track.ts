import { Path } from "scripting"
import type { AbortSignal } from "scripting"
import {
  AUDIO_FORMAT_AAC_24,
  canonicalTrackLink,
  fetchAudioFiles,
  fetchTrack,
  resolveAudioStorage,
  splitSpotifyLink,
} from "../spotify"
import type { Bytes, ExtendedAudioFileInfo, ImageInfo, ResolvedAudioStorage, SpotifySession, TrackInfo } from "../spotify"
import { applyFlacMetadataFile, applyOggMetadataFile, convertSpACToM4A, isSpACHeader, mp4TagsFromFlac, retagMp4File } from "../media"
import type { FlacComment, FlacCover } from "../media"
import { decryptFile, deriveKey } from "../playplay"
import { audioBitrate, audioCandidates, audioExtension, candidateError, isFlacFormat, isOggFormat, type AudioQuality } from "./candidates"
import { downloadCiphertext, partPathFor } from "./cdn"
import { commitTemp, readHeader, removeIfExists, tempPathFor } from "./files"
import { throwIfAborted } from "./http"
import { selectAudioLicense, type LicenseChoice } from "./license"
import { renderOutputPath, resolveOutputPath, type DuplicateMode, type OutputPathResolution } from "./paths"
import { downloadCover, largestCover, trackComments } from "./tags"

export type DownloadStage = "wait" | "metadata" | "license" | "derive" | "download" | "decrypt" | "tags"

export interface DownloadProgress {
  stage: DownloadStage
  done?: number
  total?: number
  message?: string
}

export interface DownloadTrackOptions {
  outputDirectory: string
  template?: string
  quality?: AudioQuality
  onDuplicate?: DuplicateMode
  reservedPaths?: Set<string>
  signal?: AbortSignal
  onProgress?: (progress: DownloadProgress) => void
}

export interface DownloadTrackResult {
  path: string
  skipped: boolean
  format: number
  bitrate: number
  bytes: number
}

interface Settled<T> {
  ok: boolean
  value?: T
  error?: unknown
}

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value: T): Settled<T> => ({ ok: true, value }),
    (error: unknown): Settled<T> => ({ ok: false, error }),
  )
}

function validHeader(header: Bytes, format: number): boolean {
  if (isFlacFormat(format)) return header[0] === 0x66 && header[1] === 0x4c && header[2] === 0x61 && header[3] === 0x43
  if (isOggFormat(format)) return header[0] === 0x4f && header[1] === 0x67 && header[2] === 0x67 && header[3] === 0x53
  if (format === AUDIO_FORMAT_AAC_24) return isSpACHeader(header)
  return true
}

export async function downloadTrack(session: SpotifySession, link: string, options: DownloadTrackOptions): Promise<DownloadTrackResult> {
  const notify = (progress: DownloadProgress): void => { options.onProgress?.(progress) }
  const parsed = splitSpotifyLink(link)
  if (parsed.kind !== "track" || parsed.id === "") throw new Error("a Spotify track link is required")
  const canonical: string = canonicalTrackLink(link)
  if (canonical === "") throw new Error("invalid Spotify track link")
  const quality: AudioQuality = options.quality ?? "best"

  notify({ stage: "metadata" })
  const uri: string = "spotify:track:" + parsed.id
  const [track, files]: [TrackInfo, ExtendedAudioFileInfo[]] = await Promise.all([fetchTrack(session, uri), fetchAudioFiles(session, uri)])
  const candidates: ExtendedAudioFileInfo[] = audioCandidates(files, quality)
  if (candidates.length === 0) throw candidateError(quality)

  const image: ImageInfo | null = largestCover(track)
  const coverPromise: Promise<FlacCover | null> = image === null
    ? Promise.resolve(null)
    : downloadCover(image).catch((): null => null)

  notify({ stage: "license" })
  const first: ExtendedAudioFileInfo = candidates[0]
  const firstStorage: Promise<Settled<ResolvedAudioStorage>> = settle(resolveAudioStorage(session, first.file.fileId, first.file.format))
  const choice: LicenseChoice = await selectAudioLicense(session, candidates, { allowFallback: quality === "best" })
  const file = choice.entry.file
  const bitrate: number = audioBitrate(choice.entry)

  notify({ stage: "derive" })
  const deriveTask: Promise<Settled<Bytes>> = settle(deriveKey(choice.license))
  let resolved: ResolvedAudioStorage | null = null
  if (choice.entry === first) {
    const prefetched: Settled<ResolvedAudioStorage> = await firstStorage
    if (prefetched.ok && prefetched.value !== undefined) resolved = prefetched.value
  }
  if (resolved === null) resolved = await resolveAudioStorage(session, file.fileId, file.format)
  const derived: Settled<Bytes> = await deriveTask
  if (!derived.ok || derived.value === undefined) throw derived.error
  const key: Bytes = derived.value
  if (resolved.cdnUrls.length === 0) throw new Error("Spotify returned no CDN URL")

  const extension: string = audioExtension(file.format)
  const rendered: string = renderOutputPath(track, extension, { template: options.template, outputDirectory: options.outputDirectory })
  const resolution: OutputPathResolution = resolveOutputPath(rendered, options.onDuplicate ?? "skip", options.reservedPaths)
  if (resolution.skipped) {
    return { path: resolution.path, skipped: true, format: file.format, bitrate, bytes: FileManager.statSync(resolution.path).size }
  }
  const outputPath: string = resolution.path
  FileManager.createDirectorySync(Path.dirname(outputPath), true)
  const partPath: string = partPathFor(outputPath, file.fileId, file.format)

  notify({ stage: "download" })
  const cipherBytes: number = await downloadCiphertext({
    session,
    file,
    urls: resolved.cdnUrls,
    partPath,
    signal: options.signal,
    onProgress: (done: number, total: number): void => { notify({ stage: "download", done, total }) },
  })

  notify({ stage: "decrypt", done: 0, total: cipherBytes })
  const flac: boolean = isFlacFormat(file.format)
  const ogg: boolean = isOggFormat(file.format)
  const spac: boolean = file.format === AUDIO_FORMAT_AAC_24
  const rawPath: string = outputPath + ".raw"
  const tempPath: string = tempPathFor(outputPath)
  try {
    throwIfAborted(options.signal)
    await decryptFile({
      key,
      input: partPath,
      output: rawPath,
      signal: options.signal,
      onProgress: (done: number): void => { notify({ stage: "decrypt", done, total: cipherBytes }) },
    })
    removeIfExists(partPath)
    throwIfAborted(options.signal)
    const header: Bytes = readHeader(rawPath, 12)
    if (!validHeader(header, file.format)) throw new Error("the decoded file does not match format " + file.format)
    if (flac || ogg) {
      notify({ stage: "tags" })
      const cover: FlacCover | null = await coverPromise
      const comments: FlacComment[] = trackComments(track, canonical)
      if (flac) applyFlacMetadataFile(rawPath, outputPath, comments, cover)
      else applyOggMetadataFile(rawPath, outputPath, comments, cover)
      removeIfExists(rawPath)
    } else if (spac) {
      notify({ stage: "tags" })
      const cover: FlacCover | null = await coverPromise
      const comments: FlacComment[] = trackComments(track, canonical)
      convertSpACToM4A(rawPath, tempPath)
      retagMp4File(tempPath, mp4TagsFromFlac(comments, cover))
      commitTemp(tempPath, outputPath)
      removeIfExists(rawPath)
    }
  } catch (error) {
    removeIfExists(rawPath)
    removeIfExists(tempPath)
    throw error
  }
  return { path: outputPath, skipped: false, format: file.format, bitrate, bytes: FileManager.statSync(outputPath).size }
}
