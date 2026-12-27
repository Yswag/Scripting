import type { AbortSignal } from "scripting"
import { throwIfAborted } from "../async"
import type { AmpClient } from "../apple/amp"
import type { StoreClient } from "../apple/store"
import type { AudioQuality } from "../hls"
import type { LyricsFormat } from "../lyrics"
import type { Mp4Runtime } from "../mp4"
import type { PathFormatter } from "../paths"

export interface DownloadContext {
  store: StoreClient
  amp: AmpClient
  runtime: Mp4Runtime
  paths: PathFormatter
}

export type DownloadPhase = "prepare" | "stream" | "transfer" | "finalize"

export interface DownloadProgress {
  phase: DownloadPhase
  completed: number
  total: number | null
}

export interface DownloadOptions {
  quality?: AudioQuality
  embeddedLyrics?: LyricsFormat | null
  lyricsFile?: LyricsFormat | null
  overwrite?: boolean
  signal?: AbortSignal
  onProgress?: (progress: DownloadProgress) => void
}

export interface DownloadWarning {
  kind: "cover" | "lyrics" | "tags"
  message: string
}

export type SkipReason = "exists" | "not-found" | "not-streamable"

export type LyricsFileStatus = "written" | "skipped" | "unavailable" | "failed"

export interface LyricsFileResult {
  status: LyricsFileStatus
  path: string | null
  message: string | null
}

export type DownloadResult =
  | { status: "done"; path: string; size: number; warnings: DownloadWarning[]; lyricsFile: LyricsFileResult | null; substituteAlbum?: string | null }
  | { status: "skipped"; reason: SkipReason; path: string | null; message: string; lyricsFile: LyricsFileResult | null }
  | { status: "unsupported"; message: string }

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function settle<T>(task: Promise<T>, kind: DownloadWarning["kind"], warnings: DownloadWarning[], signal?: AbortSignal): Promise<T | undefined> {
  try {
    return await task
  } catch (error) {
    throwIfAborted(signal)
    warnings.push({ kind, message: errorMessage(error) })
    return undefined
  }
}
