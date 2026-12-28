import type { ImageInfo, TrackInfo } from "../spotify"
import { bytesToHex } from "../spotify"
import type { FlacComment, FlacCover } from "../media"
import { fetchWithRetry } from "./http"

export function largestCover(track: TrackInfo): ImageInfo | null {
  const album = track.album
  if (album === null) return null
  let selected: ImageInfo | null = null
  for (const image of album.cover.concat(album.coverGroup)) {
    if (image.fileId.length === 0) continue
    if (selected === null || image.width * image.height > selected.width * selected.height) selected = image
  }
  return selected
}

export function trackComments(track: TrackInfo, link: string): FlacComment[] {
  const comments: FlacComment[] = []
  const add = (key: string, value: string): void => {
    if (value !== "") comments.push({ key, value })
  }
  const artistNames: string = track.artists.map((artist): string => artist.name).filter((name: string): boolean => name !== "").join(", ")
  const album = track.album
  const albumArtist: string = album !== null && album.artists.length > 0 && album.artists[0].name !== "" ? album.artists[0].name : artistNames
  add("TITLE", track.name)
  add("ARTIST", artistNames)
  add("ALBUMARTIST", albumArtist)
  add("SPOTIFY_URL", link)
  if (track.number > 0) add("TRACKNUMBER", String(track.number))
  if (track.discNumber > 0) add("DISCNUMBER", String(track.discNumber))
  for (const external of track.externalIds) {
    if (external.type.toLowerCase() === "isrc") add("ISRC", external.id)
  }
  add("COMPOSER", track.composers.filter((name: string): boolean => name !== "").join(", "))
  if (album !== null) {
    add("ALBUM", album.name)
    const date = album.date
    if (date !== null && date.year > 0) {
      let value: string = String(date.year)
      if (date.month > 0) {
        value += "-" + String(date.month).padStart(2, "0")
        if (date.day > 0) value += "-" + String(date.day).padStart(2, "0")
      }
      add("DATE", value)
    }
    add("COPYRIGHT", album.copyright.filter((text: string): boolean => text !== "").join("\n"))
  }
  return comments
}

export async function downloadCover(image: ImageInfo): Promise<FlacCover> {
  const outcome = await fetchWithRetry("https://i.scdn.co/image/" + bytesToHex(image.fileId))
  if (outcome.status !== 200) throw new Error("Cover HTTP " + outcome.status)
  const data = outcome.body
  if (data.length === 0 || data.length > 16 * 1024 * 1024) throw new Error("invalid cover size")
  const mime: string = data[0] === 0x89 && data[1] === 0x50 ? "image/png" : "image/jpeg"
  return { mime, data }
}
