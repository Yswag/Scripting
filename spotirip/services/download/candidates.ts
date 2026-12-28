import type { ExtendedAudioFileInfo } from "../spotify"
import {
  AUDIO_FORMAT_AAC_24,
  AUDIO_FORMAT_FLAC,
  AUDIO_FORMAT_FLAC_24BIT,
  AUDIO_FORMAT_OGG_VORBIS_160,
  AUDIO_FORMAT_OGG_VORBIS_160_UNENCRYPTED,
  AUDIO_FORMAT_OGG_VORBIS_320,
  AUDIO_FORMAT_OGG_VORBIS_96,
} from "../spotify"

export type AudioQuality = "best" | "flac" | "ogg320" | "ogg160" | "aac"

export function isOggFormat(format: number): boolean {
  return format === AUDIO_FORMAT_OGG_VORBIS_96 || format === AUDIO_FORMAT_OGG_VORBIS_160 ||
    format === AUDIO_FORMAT_OGG_VORBIS_320 || format === AUDIO_FORMAT_OGG_VORBIS_160_UNENCRYPTED
}

export function isFlacFormat(format: number): boolean {
  return format === AUDIO_FORMAT_FLAC || format === AUDIO_FORMAT_FLAC_24BIT
}

export function supportedAudioFormat(format: number): boolean {
  return isFlacFormat(format) || isOggFormat(format) || format === AUDIO_FORMAT_AAC_24
}

export function matchesAudioQuality(format: number, quality: AudioQuality): boolean {
  if (quality === "best") return true
  if (quality === "flac") return isFlacFormat(format)
  if (quality === "ogg320") return format === AUDIO_FORMAT_OGG_VORBIS_320
  if (quality === "ogg160") return format === AUDIO_FORMAT_OGG_VORBIS_160 || format === AUDIO_FORMAT_OGG_VORBIS_160_UNENCRYPTED
  if (quality === "aac") return format === AUDIO_FORMAT_AAC_24
  return false
}

function nominalBitrate(format: number): number {
  if (format === AUDIO_FORMAT_OGG_VORBIS_320) return 320000
  if (format === AUDIO_FORMAT_OGG_VORBIS_160 || format === AUDIO_FORMAT_OGG_VORBIS_160_UNENCRYPTED) return 160000
  if (format === AUDIO_FORMAT_OGG_VORBIS_96) return 96000
  return 0
}

function rank(format: number): number {
  if (format === AUDIO_FORMAT_FLAC_24BIT) return 3
  if (format === AUDIO_FORMAT_FLAC) return 2
  return 1
}

export function audioBitrate(entry: ExtendedAudioFileInfo): number {
  return entry.averageBitrate > 0 ? entry.averageBitrate : nominalBitrate(entry.file.format)
}

export function compareAudioQuality(left: ExtendedAudioFileInfo, right: ExtendedAudioFileInfo): number {
  const delta: number = rank(right.file.format) - rank(left.file.format)
  if (delta !== 0) return delta
  return audioBitrate(right) - audioBitrate(left)
}

export function audioCandidates(files: ExtendedAudioFileInfo[], quality: AudioQuality): ExtendedAudioFileInfo[] {
  return files
    .filter((entry): boolean => supportedAudioFormat(entry.file.format) && matchesAudioQuality(entry.file.format, quality))
    .sort(compareAudioQuality)
}

export function formatName(format: number): string {
  if (format === AUDIO_FORMAT_FLAC_24BIT) return "FLAC 24-bit (lossless)"
  if (format === AUDIO_FORMAT_FLAC) return "FLAC (lossless)"
  if (isOggFormat(format)) return "Ogg Vorbis"
  if (format === AUDIO_FORMAT_AAC_24) return "AAC"
  return "format " + format
}

export function audioDescription(entry: ExtendedAudioFileInfo): string {
  const name: string = formatName(entry.file.format)
  if (entry.averageBitrate > 0) return name + ", approximately " + Math.round(entry.averageBitrate / 1000) + " kbit/s"
  return name
}

export function audioExtension(format: number): string {
  if (isFlacFormat(format)) return ".flac"
  if (isOggFormat(format)) return ".ogg"
  if (format === AUDIO_FORMAT_AAC_24) return ".m4a"
  return ".audio"
}

export function candidateError(quality: AudioQuality): Error {
  if (quality === "aac") return new Error("this track does not offer AAC")
  if (quality === "best") return new Error("no supported audio format is available for this track; supported formats: FLAC and Ogg Vorbis")
  return new Error("this track does not offer the requested format (" + quality + ")")
}
