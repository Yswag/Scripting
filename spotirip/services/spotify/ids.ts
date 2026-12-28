import { bigIntToBytesFixed, bytesToBigInt, type Bytes } from "./crypto"

const BASE62_ALPHABET: string = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"

export const AUDIO_FORMAT_OGG_VORBIS_96: number = 0
export const AUDIO_FORMAT_OGG_VORBIS_160: number = 1
export const AUDIO_FORMAT_OGG_VORBIS_320: number = 2
export const AUDIO_FORMAT_AAC_24: number = 8
export const AUDIO_FORMAT_FLAC: number = 16
export const AUDIO_FORMAT_FLAC_24BIT: number = 22
export const AUDIO_FORMAT_OGG_VORBIS_160_UNENCRYPTED: number = 27

export function gidToBase62(gid: Bytes): string {
  let value: bigint = bytesToBigInt(gid)
  let text: string = ""
  while (value > 0n) {
    text = BASE62_ALPHABET[Number(value % 62n)] + text
    value /= 62n
  }
  if (text === "") text = "0"
  return text.padStart(22, "0")
}

export function base62ToGid(id: string): Bytes {
  if (id.length < 21 || id.length > 22) throw new Error("invalid base62 id: " + id)
  let value: bigint = 0n
  for (let index = 0; index < id.length; index += 1) {
    const digit: number = BASE62_ALPHABET.indexOf(id[index])
    if (digit < 0) throw new Error("invalid base62 id: " + id)
    value = value * 62n + BigInt(digit)
  }
  if (value >= 1n << 128n) throw new Error("base62 id out of range: " + id)
  return bigIntToBytesFixed(value, 16)
}

export function spotifyUri(type: string, gid: Bytes): string {
  return "spotify:" + type + ":" + gidToBase62(gid)
}

export interface SplitSpotifyLink {
  kind: string
  id: string
}

function stripQueryTail(value: string): string {
  const cut: number = value.search(/[?#]/)
  return cut >= 0 ? value.slice(0, cut) : value
}

export function splitSpotifyLink(link: string): SplitSpotifyLink {
  for (const prefix of ["track", "episode", "album", "artist", "playlist", "show"]) {
    const uriPrefix: string = "spotify:" + prefix + ":"
    if (link.startsWith(uriPrefix)) return { kind: prefix, id: stripQueryTail(link.slice(uriPrefix.length)) }
    const marker: string = "/" + prefix + "/"
    const markerIndex: number = link.indexOf(marker)
    if (markerIndex >= 0) {
      const tail: string = stripQueryTail(link.slice(markerIndex + marker.length))
      if (prefix === "track" && tail.startsWith("spotify:track:")) return { kind: "track", id: tail.slice("spotify:track:".length) }
      return { kind: prefix, id: tail }
    }
  }
  return { kind: "", id: "" }
}

export function canonicalTrackLink(link: string): string {
  const parsed: SplitSpotifyLink = splitSpotifyLink(link)
  if (parsed.kind !== "track" && parsed.kind !== "episode") return ""
  try {
    const gid: Bytes = base62ToGid(parsed.id)
    return "https://open.spotify.com/" + parsed.kind + "/" + gidToBase62(gid)
  } catch {
    return ""
  }
}

export function parseSpotifyUri(uri: string): { type: string; gid: Bytes } | null {
  const parts: string[] = uri.split(":")
  if (parts.length !== 3 || parts[0] !== "spotify") return null
  try {
    return { type: parts[1], gid: base62ToGid(parts[2]) }
  } catch {
    return null
  }
}
