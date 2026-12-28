import type { FlacComment, FlacCover } from "../flac"
import type { Mp4Tags } from "./tags"

function parsePair(value: string): [number | undefined, number | undefined] {
  const parts: string[] = value.split("/")
  const number: number = parseInt(parts[0].trim(), 10)
  const total: number = parts.length > 1 ? parseInt(parts[1].trim(), 10) : NaN
  return [
    Number.isInteger(number) && number > 0 ? number : undefined,
    Number.isInteger(total) && total > 0 ? total : undefined,
  ]
}

export function mp4TagsFromFlac(comments: FlacComment[], cover: FlacCover | null): Mp4Tags {
  const tags: Mp4Tags = {}
  for (const comment of comments) {
    if (comment.value === "") continue
    switch (comment.key.toUpperCase()) {
      case "TITLE": tags.title = comment.value; break
      case "ARTIST": tags.artist = comment.value; break
      case "ALBUM": tags.album = comment.value; break
      case "ALBUMARTIST": tags.albumArtist = comment.value; break
      case "COMPOSER": tags.composer = comment.value; break
      case "COPYRIGHT": tags.copyright = comment.value; break
      case "DATE": tags.releaseDate = comment.value; break
      case "ISRC": tags.isrc = comment.value; break
      case "SPOTIFY_URL": tags.spotifyUrl = comment.value; break
      case "TRACKNUMBER": {
        const [number, total] = parsePair(comment.value)
        if (number !== undefined) tags.trackNumber = number
        if (total !== undefined) tags.trackTotal = total
        break
      }
      case "DISCNUMBER": {
        const [number, total] = parsePair(comment.value)
        if (number !== undefined) tags.discNumber = number
        if (total !== undefined) tags.discTotal = total
        break
      }
      case "COMMENT": tags.comment = comment.value; break
    }
  }
  if (cover !== null) {
    tags.cover = {
      format: cover.mime.toLowerCase().indexOf("png") >= 0 ? "png" : "jpeg",
      data: cover.data,
    }
  }
  return tags
}
