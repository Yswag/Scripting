import type { AbortSignal } from "scripting"
import type { MediaRef } from "../catalog"
import { StoreUnavailableError } from "../apple/store"
import { findLocalVersion, libraryCatalogId } from "../local-version"
import { downloadUploadedSong, downloadUploadedVideo } from "./direct"
import { downloadCatalogSong } from "./song"
import type { DownloadContext, DownloadOptions, DownloadResult } from "./types"

export type {
  DownloadContext,
  DownloadOptions,
  DownloadPhase,
  DownloadProgress,
  DownloadResult,
  DownloadWarning,
  LyricsFileResult,
  LyricsFileStatus,
  SkipReason,
} from "./types"

async function downloadIfAvailable(ctx: DownloadContext, trackId: string, options: DownloadOptions): Promise<DownloadResult | null> {
  try {
    return await downloadCatalogSong(ctx, trackId, options)
  } catch (error) {
    if (error instanceof StoreUnavailableError) return null
    throw error
  }
}

async function downloadSong(ctx: DownloadContext, ref: MediaRef, options: DownloadOptions): Promise<DownloadResult> {
  const { signal } = options
  const catalogId = ref.library ? await libraryCatalogId(ctx.amp, ref, signal) : ref.id
  if (catalogId === null) return downloadUploadedSong(ctx, ref, options)
  const storefront = await ctx.amp.storefront()
  const json = await ctx.amp.get(`/v1/catalog/${storefront}/songs/${catalogId}`, {}, signal)
  if (json?.data?.[0]?.attributes?.playParams) {
    const result = await downloadIfAvailable(ctx, catalogId, options)
    if (result !== null) return result
  }
  const local = await findLocalVersion(ctx.amp, storefront, ref, signal)
  if (local !== null) {
    const result = await downloadIfAvailable(ctx, local.id, options)
    if (result !== null) return result.status === "done" ? { ...result, substituteAlbum: local.albumTitle } : result
  }
  if (json === null) return { status: "skipped", reason: "not-found", path: null, message: "song is unavailable in this storefront", lyricsFile: null }
  return { status: "skipped", reason: "not-streamable", path: null, message: "song is not streamable", lyricsFile: null }
}

export async function downloadMedia(ctx: DownloadContext, ref: MediaRef, options: DownloadOptions = {}): Promise<DownloadResult> {
  options.onProgress?.({ phase: "prepare", completed: 0, total: null })
  switch (ref.type) {
    case "song": return downloadSong(ctx, ref, options)
    case "uploaded-video": return downloadUploadedVideo(ctx, ref, options)
    case "music-video": return { status: "unsupported", message: "music videos are not supported yet" }
  }
}
