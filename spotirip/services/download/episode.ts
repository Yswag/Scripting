import { Path } from "scripting"
import {
  AUDIO_FORMAT_AAC_24,
  AUDIO_FORMAT_OGG_VORBIS_96,
  AUDIO_FORMAT_OGG_VORBIS_160,
  AUDIO_FORMAT_OGG_VORBIS_160_UNENCRYPTED,
  AUDIO_FORMAT_OGG_VORBIS_320,
  PlayPlayStatusError,
  canonicalTrackLink,
  fetchEpisode,
  resolveAudioStorage,
  splitSpotifyLink,
  spotifyUri,
} from "../spotify"
import type { AlbumInfo, AudioFileInfo, Bytes, EpisodeInfo, ExtendedAudioFileInfo, ImageInfo, ResolvedAudioStorage, SpotifySession, TrackInfo } from "../spotify"
import { decryptFile, deriveKey } from "../playplay"
import { applyOggMetadataFile, convertSpACToM4A, isSpACHeader, mp4TagsFromFlac, retagMp4File } from "../media"
import type { FlacComment, FlacCover } from "../media"
import { audioBitrate, audioCandidates, audioDescription, audioExtension, type AudioQuality } from "./candidates"
import { downloadCiphertext, partPathFor } from "./cdn"
import { commitTemp, readHeader, removeIfExists, tempPathFor } from "./files"
import { throwIfAborted } from "./http"
import { acquireLicense } from "./license"
import { renderEpisodePath, resolveOutputPath, type OutputPathResolution } from "./paths"
import { downloadCover, largestCover, trackComments } from "./tags"
import type { DownloadProgress, DownloadTrackOptions, DownloadTrackResult } from "./track"

export const EPISODE_ALBUM_TYPE_PODCAST: number = 5
export const NO_EPISODE_AUDIO_FORMAT: string = "no supported podcast audio format is available; supported formats: OGG Vorbis 96/160/320 and AAC 24"

export function isClearAudioFormat(format: number): boolean {
  return format === AUDIO_FORMAT_OGG_VORBIS_160_UNENCRYPTED
}

export function supportedEpisodeAudio(files: AudioFileInfo[]): AudioFileInfo[] {
  const supported: AudioFileInfo[] = []
  for (const file of files) {
    if (file.format === AUDIO_FORMAT_OGG_VORBIS_96 || file.format === AUDIO_FORMAT_OGG_VORBIS_160 ||
      file.format === AUDIO_FORMAT_OGG_VORBIS_320 || file.format === AUDIO_FORMAT_OGG_VORBIS_160_UNENCRYPTED ||
      file.format === AUDIO_FORMAT_AAC_24) {
      supported.push(file)
    }
  }
  return supported
}

export function episodeTrack(episode: EpisodeInfo, canonicalUri: string = ""): TrackInfo {
  const show = episode.show
  let artistName: string = show !== null ? show.name : ""
  if (artistName === "" && show !== null) artistName = show.publisher
  const artists: { gid: Bytes; name: string }[] = []
  if (artistName !== "") artists.push({ gid: new Uint8Array(0), name: artistName })
  const cover: ImageInfo[] = episode.coverImage.length > 0 ? episode.coverImage : (show !== null ? show.coverImage : [])
  const copyright: string[] = show !== null && show.copyright !== "" ? [show.copyright] : []
  const album: AlbumInfo = {
    gid: new Uint8Array(0),
    name: show !== null ? show.name : "",
    artists,
    type: EPISODE_ALBUM_TYPE_PODCAST,
    label: show !== null ? show.publisher : "",
    date: episode.publishTime,
    cover: [],
    coverGroup: cover,
    externalIds: [],
    discs: [],
    copyright,
  }
  return {
    gid: episode.gid,
    name: episode.name,
    album,
    artists,
    number: episode.number,
    discNumber: 0,
    duration: episode.duration,
    externalIds: [],
    files: episode.audio,
    hasLyrics: false,
    originalTitle: "",
    versionTitle: "",
    composers: [],
    canonicalUri: canonicalUri !== "" ? canonicalUri : (episode.gid.length === 16 ? spotifyUri("episode", episode.gid) : ""),
    originalVideos: [],
    audioFormats: [],
  }
}

function validOggHeader(header: Bytes): boolean {
  return header[0] === 0x4f && header[1] === 0x67 && header[2] === 0x67 && header[3] === 0x53
}

function licenseStatus(error: unknown): number {
  return error instanceof PlayPlayStatusError ? error.statusCode : 0
}

function refusedAlternativeMessage(candidates: ExtendedAudioFileInfo[], start: number, refused: string): string {
  const alternatives: string[] = candidates.slice(start + 1).map(audioDescription)
  if (alternatives.length === 0) return "Spotify refused " + refused + " for this track and no other supported format is available"
  return "Spotify refused " + refused + " for this track; available alternatives: " + alternatives.join(", ")
}

interface EpisodeChoice {
  entry: ExtendedAudioFileInfo
  license: Bytes | null
  tried: string[]
}

async function pickEpisodeAudio(session: SpotifySession, candidates: ExtendedAudioFileInfo[], allowFallback: boolean): Promise<EpisodeChoice> {
  const tried: string[] = []
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate: ExtendedAudioFileInfo = candidates[index]
    if (isClearAudioFormat(candidate.file.format)) return { entry: candidate, license: null, tried }
    try {
      const license: Bytes = await acquireLicense(session, candidate.file.fileId)
      return { entry: candidate, license, tried }
    } catch (error) {
      tried.push(audioDescription(candidate))
      const status: number = licenseStatus(error)
      if (status === 429) {
        const detail: string = error instanceof Error ? error.message : String(error)
        throw new Error("Spotify is rate limiting this account: " + detail)
      }
      if (status !== 403) throw error
      if (!allowFallback) throw new Error(refusedAlternativeMessage(candidates, index, tried[0]))
    }
  }
  if (tried.length === 0) throw new Error("no audio candidate is available")
  throw new Error("Spotify refused the license for every available format (" + tried.join(", ") + ")")
}

export async function downloadEpisode(session: SpotifySession, link: string, options: DownloadTrackOptions): Promise<DownloadTrackResult> {
  const notify = (progress: DownloadProgress): void => { options.onProgress?.(progress) }
  const parsed = splitSpotifyLink(link)
  if (parsed.kind !== "episode" || parsed.id === "") throw new Error("a Spotify episode link is required")
  const canonical: string = canonicalTrackLink(link)
  if (canonical === "") throw new Error("invalid Spotify episode link")
  const quality: AudioQuality = options.quality ?? "best"

  notify({ stage: "metadata" })
  const episode: EpisodeInfo = await fetchEpisode(session, "spotify:episode:" + parsed.id)
  const track: TrackInfo = episodeTrack(episode, canonical)
  const available: ExtendedAudioFileInfo[] = supportedEpisodeAudio(episode.audio).map((file: AudioFileInfo): ExtendedAudioFileInfo => {
    return { file, averageBitrate: 0 }
  })
  const candidates: ExtendedAudioFileInfo[] = audioCandidates(available, quality)
  if (candidates.length === 0) throw new Error(NO_EPISODE_AUDIO_FORMAT)

  notify({ stage: "license" })
  const choice: EpisodeChoice = await pickEpisodeAudio(session, candidates, quality === "best")
  const file = choice.entry.file
  const bitrate: number = audioBitrate(choice.entry)
  const resolved: ResolvedAudioStorage = await resolveAudioStorage(session, file.fileId, file.format)
  if (resolved.cdnUrls.length === 0) throw new Error("Spotify returned no CDN URL")

  let key: Bytes | null = null
  if (choice.license !== null) {
    notify({ stage: "derive" })
    key = await deriveKey(choice.license)
  }

  const extension: string = audioExtension(file.format)
  const rendered: string = renderEpisodePath(track, extension, options.outputDirectory)
  const resolution: OutputPathResolution = resolveOutputPath(rendered, options.onDuplicate ?? "skip", options.reservedPaths)
  if (resolution.skipped) {
    return { path: resolution.path, skipped: true, format: file.format, bitrate, bytes: FileManager.statSync(resolution.path).size }
  }
  const outputPath: string = resolution.path
  FileManager.createDirectorySync(Path.dirname(outputPath), true)
  const partPath: string = partPathFor(outputPath, file.fileId, file.format)
  const spac: boolean = file.format === AUDIO_FORMAT_AAC_24
  const image: ImageInfo | null = largestCover(track)
  const coverPromise: Promise<FlacCover | null> = image === null
    ? Promise.resolve(null)
    : downloadCover(image).catch((): null => null)

  notify({ stage: "download" })
  const cipherBytes: number = await downloadCiphertext({
    session,
    file,
    urls: resolved.cdnUrls,
    partPath,
    signal: options.signal,
    onProgress: (done: number, total: number): void => { notify({ stage: "download", done, total }) },
  })

  const rawPath: string = outputPath + ".raw"
  const tempPath: string = tempPathFor(outputPath)
  try {
    throwIfAborted(options.signal)
    if (key === null) {
      commitTemp(partPath, rawPath)
    } else {
      notify({ stage: "decrypt", done: 0, total: cipherBytes })
      await decryptFile({
        key,
        input: partPath,
        output: rawPath,
        signal: options.signal,
        onProgress: (done: number): void => { notify({ stage: "decrypt", done, total: cipherBytes }) },
      })
      removeIfExists(partPath)
    }
    throwIfAborted(options.signal)
    const header: Bytes = readHeader(rawPath, 12)
    if (spac ? !isSpACHeader(header) : !validOggHeader(header)) throw new Error("the decoded file does not match format " + file.format)
    notify({ stage: "tags" })
    const cover: FlacCover | null = await coverPromise
    const comments: FlacComment[] = trackComments(track, canonical)
    if (spac) {
      convertSpACToM4A(rawPath, tempPath)
      retagMp4File(tempPath, mp4TagsFromFlac(comments, cover))
      commitTemp(tempPath, outputPath)
    } else {
      applyOggMetadataFile(rawPath, outputPath, comments, cover)
    }
    removeIfExists(rawPath)
  } catch (error) {
    removeIfExists(rawPath)
    removeIfExists(tempPath)
    throw error
  }
  return { path: outputPath, skipped: false, format: file.format, bitrate, bytes: FileManager.statSync(outputPath).size }
}
