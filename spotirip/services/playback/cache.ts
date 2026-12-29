import { Path } from "scripting"
import {
  AUDIO_FORMAT_AAC_24,
  PlayPlayStatusError,
  canonicalTrackLink,
  fetchAudioFiles,
  fetchEpisode,
  resolveAudioStorage,
  splitSpotifyLink,
} from "../spotify"
import type { AudioFileInfo, Bytes, EpisodeInfo, ExtendedAudioFileInfo, ResolvedAudioStorage, SpotifySession } from "../spotify"
import { audioBitrate, audioCandidates, audioDescription, audioExtension, candidateError, isFlacFormat, isOggFormat } from "../download/candidates"
import { downloadCiphertext, partPathFor } from "../download/cdn"
import { commitTemp, readHeader, removeIfExists, tempPathFor } from "../download/files"
import { acquireLicense, selectAudioLicense } from "../download/license"
import { NO_EPISODE_AUDIO_FORMAT, isClearAudioFormat, supportedEpisodeAudio } from "../download/episode"
import { convertSpACToM4A, isSpACHeader } from "../media"
import { decryptFile, deriveKey } from "../playplay"

export interface PreparedStream {
  path: string
  format: number
  bitrate: number
}

interface CacheEntry {
  file: string
  format: number
  bitrate: number
  cachedAt: number
}

interface Settled<T> {
  ok: boolean
  value?: T
  error?: unknown
}

interface EpisodeChoice {
  file: AudioFileInfo
  license: Bytes | null
}

const CACHE_ROOT: string = Path.join(FileManager.appGroupDocumentsDirectory, "SpotiRip", "cache", "stream")
const INDEX_PATH: string = Path.join(CACHE_ROOT, "index.json")
const MAX_ENTRIES: number = 6

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value: T): Settled<T> => ({ ok: true, value }),
    (error: unknown): Settled<T> => ({ ok: false, error }),
  )
}

function statusOf(error: unknown): number {
  return error instanceof PlayPlayStatusError ? error.statusCode : 0
}

function readIndex(): Record<string, CacheEntry> {
  try {
    if (!FileManager.existsSync(INDEX_PATH)) return {}
    const parsed = JSON.parse(FileManager.readAsStringSync(INDEX_PATH)) as Record<string, unknown>
    const index: Record<string, CacheEntry> = {}
    for (const key of Object.keys(parsed)) {
      const raw = parsed[key] as Partial<CacheEntry> | null
      if (raw === null || typeof raw !== "object") continue
      if (typeof raw.file !== "string" || typeof raw.format !== "number" || typeof raw.bitrate !== "number" || typeof raw.cachedAt !== "number") continue
      index[key] = { file: raw.file, format: raw.format, bitrate: raw.bitrate, cachedAt: raw.cachedAt }
    }
    return index
  } catch {
    return {}
  }
}

function writeIndex(index: Record<string, CacheEntry>): void {
  try {
    FileManager.createDirectorySync(CACHE_ROOT, true)
    FileManager.writeAsStringSync(INDEX_PATH, JSON.stringify(index))
  } catch {}
}

function pruneIndex(index: Record<string, CacheEntry>): void {
  const entries: Array<[string, CacheEntry]> = Object.entries(index)
  if (entries.length <= MAX_ENTRIES) return
  entries.sort((left: [string, CacheEntry], right: [string, CacheEntry]): number => left[1].cachedAt - right[1].cachedAt)
  const excess: number = entries.length - MAX_ENTRIES
  for (let position = 0; position < excess; position += 1) {
    const entry: [string, CacheEntry] = entries[position]
    removeIfExists(Path.join(CACHE_ROOT, entry[1].file))
    delete index[entry[0]]
  }
}

function cachedStream(key: string): PreparedStream | null {
  const index: Record<string, CacheEntry> = readIndex()
  const entry: CacheEntry | undefined = index[key]
  if (entry === undefined) return null
  const path: string = Path.join(CACHE_ROOT, entry.file)
  if (!FileManager.existsSync(path)) {
    delete index[key]
    writeIndex(index)
    return null
  }
  return { path, format: entry.format, bitrate: entry.bitrate }
}

function storeStream(key: string, file: string, format: number, bitrate: number): void {
  const index: Record<string, CacheEntry> = readIndex()
  index[key] = { file, format, bitrate, cachedAt: Date.now() }
  pruneIndex(index)
  writeIndex(index)
}

function validHeader(header: Bytes, format: number): boolean {
  if (isFlacFormat(format)) return header[0] === 0x66 && header[1] === 0x4c && header[2] === 0x61 && header[3] === 0x43
  if (isOggFormat(format)) return header[0] === 0x4f && header[1] === 0x67 && header[2] === 0x67 && header[3] === 0x53
  if (format === AUDIO_FORMAT_AAC_24) return isSpACHeader(header)
  return true
}

async function resolveKeyAndStorage(
  session: SpotifySession,
  entry: ExtendedAudioFileInfo,
  firstEntry: ExtendedAudioFileInfo,
  firstStorage: Promise<Settled<ResolvedAudioStorage>>,
  license: Bytes | null,
): Promise<{ key: Bytes | null; resolved: ResolvedAudioStorage }> {
  const deriveTask: Promise<Settled<Bytes>> | null = license !== null ? settle(deriveKey(license)) : null
  let resolved: ResolvedAudioStorage | null = null
  if (entry === firstEntry) {
    const prefetched: Settled<ResolvedAudioStorage> = await firstStorage
    if (prefetched.ok && prefetched.value !== undefined) resolved = prefetched.value
  }
  if (resolved === null) resolved = await resolveAudioStorage(session, entry.file.fileId, entry.file.format)
  if (deriveTask === null) return { key: null, resolved }
  const derived: Settled<Bytes> = await deriveTask
  if (!derived.ok || derived.value === undefined) throw derived.error
  return { key: derived.value, resolved }
}

async function fetchAndCommit(
  session: SpotifySession,
  file: AudioFileInfo,
  key: Bytes | null,
  resolved: ResolvedAudioStorage,
  finalPath: string,
): Promise<void> {
  if (resolved.cdnUrls.length === 0) throw new Error("Spotify returned no CDN URL")
  FileManager.createDirectorySync(CACHE_ROOT, true)
  const partPath: string = partPathFor(finalPath, file.fileId, file.format)
  const decryptedPath: string = finalPath + ".raw"
  const tempPath: string = tempPathFor(finalPath)
  try {
    await downloadCiphertext({ session, file, urls: resolved.cdnUrls, partPath })
    removeIfExists(decryptedPath)
    removeIfExists(tempPath)
    let audioPath: string = partPath
    if (key !== null) {
      await decryptFile({ key, input: partPath, output: decryptedPath })
      removeIfExists(partPath)
      audioPath = decryptedPath
    }
    const header: Bytes = readHeader(audioPath, 12)
    if (!validHeader(header, file.format)) throw new Error("the decoded file does not match format " + file.format)
    if (file.format === AUDIO_FORMAT_AAC_24) {
      convertSpACToM4A(audioPath, tempPath)
      removeIfExists(audioPath)
      commitTemp(tempPath, finalPath)
    } else {
      commitTemp(audioPath, finalPath)
    }
  } catch (error) {
    removeIfExists(partPath)
    removeIfExists(decryptedPath)
    removeIfExists(tempPath)
    throw error
  }
}

async function prepareTrackStream(session: SpotifySession, canonical: string, id: string): Promise<PreparedStream> {
  const uri: string = "spotify:track:" + id
  const files: ExtendedAudioFileInfo[] = await fetchAudioFiles(session, uri)
  const candidates: ExtendedAudioFileInfo[] = audioCandidates(files, "best")
  if (candidates.length === 0) throw candidateError("best")
  const first: ExtendedAudioFileInfo = candidates[0]
  const firstStorage: Promise<Settled<ResolvedAudioStorage>> = settle(resolveAudioStorage(session, first.file.fileId, first.file.format))
  const choice = await selectAudioLicense(session, candidates, { allowFallback: true, streaming: true })
  const file: AudioFileInfo = choice.entry.file
  const bitrate: number = audioBitrate(choice.entry)
  const { key, resolved } = await resolveKeyAndStorage(session, choice.entry, first, firstStorage, choice.license)
  const fileName: string = "t-" + id + audioExtension(file.format)
  await fetchAndCommit(session, file, key, resolved, Path.join(CACHE_ROOT, fileName))
  storeStream(canonical, fileName, file.format, bitrate)
  return { path: Path.join(CACHE_ROOT, fileName), format: file.format, bitrate }
}

async function selectEpisodeAudio(session: SpotifySession, candidates: ExtendedAudioFileInfo[]): Promise<EpisodeChoice> {
  const tried: string[] = []
  for (const candidate of candidates) {
    if (isClearAudioFormat(candidate.file.format)) return { file: candidate.file, license: null }
    try {
      const license: Bytes = await acquireLicense(session, candidate.file.fileId, true)
      return { file: candidate.file, license }
    } catch (error) {
      tried.push(audioDescription(candidate))
      if (statusOf(error) === 429) throw new Error("Spotify is rate limiting this account: " + (error instanceof Error ? error.message : String(error)))
      if (statusOf(error) !== 403) throw error
    }
  }
  throw new Error("Spotify refused the license for every available format (" + tried.join(", ") + ")")
}

async function prepareEpisodeStream(session: SpotifySession, canonical: string, id: string): Promise<PreparedStream> {
  const episode: EpisodeInfo = await fetchEpisode(session, "spotify:episode:" + id)
  const available: ExtendedAudioFileInfo[] = supportedEpisodeAudio(episode.audio).map((file: AudioFileInfo): ExtendedAudioFileInfo => {
    return { file, averageBitrate: 0 }
  })
  const candidates: ExtendedAudioFileInfo[] = audioCandidates(available, "best")
  if (candidates.length === 0) throw new Error(NO_EPISODE_AUDIO_FORMAT)
  const first: ExtendedAudioFileInfo = candidates[0]
  const firstStorage: Promise<Settled<ResolvedAudioStorage>> = settle(resolveAudioStorage(session, first.file.fileId, first.file.format))
  const choice: EpisodeChoice = await selectEpisodeAudio(session, candidates)
  const entry: ExtendedAudioFileInfo | undefined = candidates.find((candidate): boolean => candidate.file.fileId === choice.file.fileId)
  const chosenEntry: ExtendedAudioFileInfo = entry ?? first
  const { key, resolved } = await resolveKeyAndStorage(session, chosenEntry, first, firstStorage, choice.license)
  const fileName: string = "e-" + id + audioExtension(choice.file.format)
  await fetchAndCommit(session, choice.file, key, resolved, Path.join(CACHE_ROOT, fileName))
  storeStream(canonical, fileName, choice.file.format, audioBitrate(chosenEntry))
  return { path: Path.join(CACHE_ROOT, fileName), format: choice.file.format, bitrate: audioBitrate(chosenEntry) }
}

export function clearStreamCache(): void {
  try {
    if (FileManager.existsSync(CACHE_ROOT)) FileManager.removeSync(CACHE_ROOT)
  } catch {}
}

export async function prepareStream(session: SpotifySession, link: string): Promise<PreparedStream> {
  const parsed = splitSpotifyLink(link)
  if ((parsed.kind !== "track" && parsed.kind !== "episode") || parsed.id === "") throw new Error("a Spotify track or episode link is required")
  const canonical: string = canonicalTrackLink(link)
  if (canonical === "") throw new Error("invalid Spotify link")
  const cached: PreparedStream | null = cachedStream(canonical)
  if (cached !== null) return cached
  if (parsed.kind === "episode") return prepareEpisodeStream(session, canonical, parsed.id)
  return prepareTrackStream(session, canonical, parsed.id)
}
