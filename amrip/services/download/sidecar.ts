import type { AbortSignal } from "scripting"
import { throwIfAborted } from "../async"
import type { AmpClient } from "../apple/amp"
import { fetchLyrics, lyricsExtension, LyricsFormatUnavailableError, needsSyllableLyrics, type Lyrics, type LyricsFormat } from "../lyrics"
import { errorMessage, type LyricsFileResult } from "./types"

export type LyricsLoader = (format: LyricsFormat) => Promise<Lyrics | null>

export function lyricsLoader(amp: AmpClient, trackId: string, signal?: AbortSignal): LyricsLoader {
  const cache = new Map<boolean, Promise<Lyrics | null>>()
  const load = (syllable: boolean): Promise<Lyrics | null> => {
    let pending = cache.get(syllable)
    if (pending === undefined) {
      pending = fetchLyrics(amp, trackId, { syllable }, signal)
      pending.catch(() => {})
      cache.set(syllable, pending)
    }
    return pending
  }
  return async (format: LyricsFormat): Promise<Lyrics | null> => {
    if (format === "enhanced-ttml") return load(true)
    if (format === "enhanced-lrc") {
      const enhanced = await load(true)
      if (enhanced !== null && enhanced.isSyllableSynced) return enhanced
    }
    return load(false)
  }
}

function sidecarPath(mediaPath: string, format: LyricsFormat): string {
  const slash = mediaPath.lastIndexOf("/")
  const dot = mediaPath.lastIndexOf(".")
  const stem = dot > slash ? mediaPath.slice(0, dot) : mediaPath
  return stem + lyricsExtension(format)
}

function readText(path: string): string {
  return FileManager.readAsStringSync(path)
}

export async function saveLyricsSidecar(mediaPath: string, format: LyricsFormat, load: LyricsLoader, overwrite: boolean, signal?: AbortSignal): Promise<LyricsFileResult> {
  const path = sidecarPath(mediaPath, format)
  try {
    const existing = FileManager.existsSync(path)
    let refresh = false
    let old: string | null = null
    if (existing && !overwrite && (format === "lrc" || format === "enhanced-lrc")) {
      old = readText(path)
      const syllables = /<\d{2,}:\d{2}\.\d{2}>/.test(old)
      refresh = (format === "enhanced-lrc" && !syllables) || (format === "lrc" && syllables)
    }
    if (existing && !overwrite && (format === "ttml" || format === "enhanced-ttml")) {
      old = readText(path)
      refresh = true
    }
    if (existing && !overwrite && !refresh) return { status: "skipped", path, message: null }
    const lyrics = await load(format)
    throwIfAborted(signal)
    if (lyrics === null) return { status: "unavailable", path: null, message: "no lyrics" }
    let contents: string
    try {
      contents = lyrics.render(format)
    } catch (error) {
      if (error instanceof LyricsFormatUnavailableError) return { status: "unavailable", path: null, message: error.message }
      throw error
    }
    if (refresh && old === contents) return { status: "skipped", path, message: null }
    FileManager.writeAsStringSync(path, contents)
    return { status: "written", path, message: null }
  } catch (error) {
    throwIfAborted(signal)
    return { status: "failed", path: null, message: errorMessage(error) }
  }
}
