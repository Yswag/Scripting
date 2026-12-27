import type { AbortSignal } from "scripting"
import type { MediaRef } from "../catalog"
import { ensureParent, fileSize, removeIfPresent } from "../files"
import { retagMp3File } from "../id3"
import { retagMp4File, type Mp4Cover, type Mp4Tags } from "../mp4"
import type { PlistValue } from "../plist"
import { downloadFile } from "../transfer"
import { coverFromPlayback, coverFromTemplate } from "./cover"
import { withDestination, type Destination } from "./destination"
import { storeAssetMetadata, tagsFromStoreMetadata } from "./track-tags"
import { settle, type DownloadContext, type DownloadOptions, type DownloadResult, type DownloadWarning } from "./types"

type PlistDict = { [key: string]: PlistValue }

const UPLOADED_SONG_EXTENSIONS = new Set(["mp3", "m4a", "mp4", "aac"])

const UPLOADED_VIDEO_QUALITIES = [
  "1080pHdVideo",
  "720pHdVideo",
  "sdVideoWithPlusAudio",
  "sdVideo",
  "sd480pVideo",
  "provisionalUploadVideo",
]

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" && url.hostname !== "" && url.username === "" && url.password === "" ? value : null
  } catch {
    return null
  }
}

async function transfer(url: string, destination: string, options: DownloadOptions): Promise<string> {
  const temporary = `${destination}.amrip-download`
  ensureParent(destination)
  return downloadFile(url, temporary, {
    signal: options.signal,
    onProgress: (completed: number, total: number | null) => options.onProgress?.({ phase: "transfer", completed, total }),
  })
}

function publish(temporary: string, destination: string): number {
  removeIfPresent(destination)
  FileManager.renameSync(temporary, destination)
  return fileSize(destination)
}

function applyFileTags(path: string, extension: string, tags: Mp4Tags, warnings: DownloadWarning[], signal?: AbortSignal): void {
  if (extension === "mp3") retagMp3File(path, tags, signal)
  else if (extension === "aac") warnings.push({ kind: "tags", message: "raw AAC files cannot carry tags" })
  else retagMp4File(path, tags, signal)
}

interface DirectFile {
  url: string
  extension: string
  tags: Mp4Tags
  fetchCover: () => Promise<Mp4Cover | undefined>
}

async function saveDirectFile(file: DirectFile, { path, exists }: Destination, options: DownloadOptions): Promise<DownloadResult> {
  const { signal } = options
  if (exists && options.overwrite !== true) {
    return { status: "skipped", reason: "exists", path, message: "file already exists", lyricsFile: null }
  }
  const coverTask = file.fetchCover()
  coverTask.catch(() => {})
  const temporary = await transfer(file.url, path, options)
  try {
    const warnings: DownloadWarning[] = []
    const tags = { ...file.tags, cover: await settle(coverTask, "cover", warnings, signal) }
    options.onProgress?.({ phase: "finalize", completed: 0, total: null })
    applyFileTags(temporary, file.extension, tags, warnings, signal)
    return { status: "done", path, size: publish(temporary, path), warnings, lyricsFile: null }
  } catch (error) {
    removeIfPresent(temporary)
    throw error
  }
}

export async function downloadUploadedSong(ctx: DownloadContext, ref: MediaRef, options: DownloadOptions): Promise<DownloadResult> {
  const { signal } = options
  const payload = await ctx.amp.webPlayback({ universalLibraryId: ref.id }, signal)
  const songs = Array.isArray(payload?.songList) ? payload.songList : []
  const song: PlistDict | undefined = songs[0]
  const assets = Array.isArray(song?.assets) ? song?.assets as PlistValue[] : []
  if (song === undefined || assets.length !== 1 || typeof assets[0] !== "object" || assets[0] === null) {
    throw new Error("download: uploaded song has no single direct asset")
  }
  const asset = assets[0] as PlistDict
  const url = httpsUrl(asset.URL)
  if (url === null) throw new Error("download: uploaded song has no HTTPS asset")
  const assetMetadata = asset.metadata as PlistDict | undefined
  const extension = String(assetMetadata?.fileExtension ?? "").toLowerCase()
  if (!UPLOADED_SONG_EXTENSIONS.has(extension)) throw new Error("download: unsupported uploaded song format")
  const metadata = storeAssetMetadata(song) ?? assetMetadata
  if (metadata === undefined) throw new Error("download: uploaded song has no tag metadata")
  const tags = tagsFromStoreMetadata(metadata)
  return withDestination(
    { base: ctx.paths.mediaPath(tags, `.${extension}`), titleId: tags.titleId, unidentified: "same", signal },
    destination => saveDirectFile({ url, extension, tags, fetchCover: () => coverFromPlayback(song, signal) }, destination, options),
  )
}

export async function downloadUploadedVideo(ctx: DownloadContext, ref: MediaRef, options: DownloadOptions): Promise<DownloadResult> {
  const { signal } = options
  const storefront = await ctx.amp.storefront()
  const json = await ctx.amp.get(`/v1/catalog/${storefront}/uploaded-videos/${ref.id}`, {}, signal)
  const record = json?.data?.[0]
  if (record === undefined) return { status: "skipped", reason: "not-found", path: null, message: "uploaded video is unavailable in this storefront", lyricsFile: null }
  const attributes = record.attributes ?? {}
  const title = typeof attributes.name === "string" && attributes.name !== "" ? attributes.name : null
  if (title === null) throw new Error("download: uploaded video has no title")
  const tokens = attributes.assetTokens ?? {}
  const url = UPLOADED_VIDEO_QUALITIES.map(quality => httpsUrl(tokens[quality])).find((value): value is string => value !== null)
  if (url === undefined) throw new Error("download: no compatible uploaded-video asset is available")
  const titleId = /^[0-9]+$/.test(record.id) ? Number(record.id) : undefined
  const tags: Mp4Tags = {
    title,
    artist: typeof attributes.artistName === "string" && attributes.artistName !== "" ? attributes.artistName : undefined,
    releaseDate: typeof attributes.uploadDate === "string" && attributes.uploadDate !== "" ? attributes.uploadDate : undefined,
    titleId,
    mediaType: 6,
  }
  const artworkUrl: string | null = typeof attributes.artwork?.url === "string" ? attributes.artwork.url : null
  return withDestination(
    { base: ctx.paths.mediaPath(tags, ".m4v"), titleId, unidentified: "different", signal },
    destination => saveDirectFile({ url, extension: "m4v", tags, fetchCover: () => coverFromTemplate(artworkUrl, signal) }, destination, options),
  )
}
