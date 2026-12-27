import type { AbortSignal } from "scripting"
import { fetchText } from "../http"
import { parseMasterPlaylist, parseMediaPlaylist, playlistParts, selectAudioVariant, type AudioQuality, type HlsPart } from "./playlist"

export type { AudioQuality, HlsPart }

export interface TrackStream {
  audioGroup: string
  parts: HlsPart[]
  keyUri: string | null
}

export async function resolveTrackStream(masterUrl: string, quality: AudioQuality = "lossless", signal?: AbortSignal): Promise<TrackStream> {
  const master = parseMasterPlaylist(await fetchText(masterUrl, { signal }), masterUrl)
  const variant = selectAudioVariant(master, quality)
  if (variant === null || variant.audioGroup === null) throw new Error(`hls: no ${quality} audio variant`)
  const playlist = parseMediaPlaylist(await fetchText(variant.url, { signal }), variant.url)
  const parts = playlistParts(playlist)
  const keyUri = playlist.keys
    .map(key => key.uri)
    .find((uri): uri is string => uri !== null && uri.startsWith("skd://") && !uri.includes("/P000000000/")) ?? null
  return { audioGroup: variant.audioGroup, parts, keyUri }
}
