import type { AudioQuality } from "../hls"
import type { LyricsFormat } from "../lyrics"
import { DEFAULT_OUTPUT, parseOutput, type OutputLocation } from "../output"
import type { QueueSettings } from "../queue"

const KEY = "amrip.settings"

export type Language = string

export type SavedOrder = "recent" | "artist" | "size"

export type QualityChoice = AudioQuality | "ask"

export interface Settings extends Required<Omit<QueueSettings, "quality">> {
  quality: QualityChoice
  region: string | null
  language: Language | null
  playback: boolean
  savedOrder: SavedOrder
  output: OutputLocation
}

export const AUDIO_QUALITIES: AudioQuality[] = ["lossless", "atmos", "high", "low"]
export const QUALITIES: QualityChoice[] = [...AUDIO_QUALITIES, "ask"]
export const LYRICS_FORMATS: LyricsFormat[] = ["text", "lrc", "enhanced-lrc", "srt", "ttml", "enhanced-ttml"]
export const SAVED_ORDERS: SavedOrder[] = ["recent", "artist", "size"]
export const MAX_CONCURRENCY = 4

export const DEFAULT_SETTINGS: Settings = {
  quality: "lossless",
  concurrency: 2,
  embeddedLyrics: "text",
  lyricsFile: "lrc",
  overwrite: false,
  region: null,
  language: null,
  playback: true,
  savedOrder: "recent",
  output: DEFAULT_OUTPUT,
}

function lyricsFormat(value: unknown, fallback: LyricsFormat | null): LyricsFormat | null {
  if (value === null) return null
  return LYRICS_FORMATS.find(format => format === value) ?? fallback
}

export function parseSettings(value: any): Settings {
  const concurrency = value?.concurrency
  return {
    quality: QUALITIES.find(quality => quality === value?.quality) ?? DEFAULT_SETTINGS.quality,
    concurrency: Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= MAX_CONCURRENCY ? concurrency : DEFAULT_SETTINGS.concurrency,
    embeddedLyrics: lyricsFormat(value?.embeddedLyrics, DEFAULT_SETTINGS.embeddedLyrics),
    lyricsFile: lyricsFormat(value?.lyricsFile, DEFAULT_SETTINGS.lyricsFile),
    overwrite: value?.overwrite === true,
    region: typeof value?.region === "string" && /^[a-z]{2}$/.test(value.region) ? value.region : null,
    language: typeof value?.language === "string" && /^[a-zA-Z][a-zA-Z0-9-]{1,23}$/.test(value.language) ? value.language : null,
    playback: value?.playback !== false,
    savedOrder: SAVED_ORDERS.find(order => order === value?.savedOrder) ?? DEFAULT_SETTINGS.savedOrder,
    output: parseOutput(value?.output),
  }
}

export function loadSettings(): Settings {
  const stored = Storage.get<string>(KEY)
  if (typeof stored !== "string") return DEFAULT_SETTINGS
  try {
    return parseSettings(JSON.parse(stored))
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function saveSettings(settings: Settings): void {
  Storage.set(KEY, JSON.stringify(settings))
}
