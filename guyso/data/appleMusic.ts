// Apple Music 連結：網站沒有，用 iTunes 搜尋找同一首歌，結果依歌曲快取。
// 韓國區的搜尋一律 0 筆，所以查台灣區；台灣區的歌名、歌手多是英文或羅馬拼音，長度是最可靠的訊號。

import { fetch } from "scripting"
import type { Song } from "../model/types"
import { shortQuery } from "../model/song"
import { artistKey, songNameKey } from "../model/today"

const STOREFRONT = "tw"
const HIT_TTL = 30 * 24 * 60 * 60 * 1000
const MISS_TTL = 24 * 60 * 60 * 1000
const VARIANT = /instrumental|\binst\b|sped up|slowed|remix|\blive\b|acoustic|ver\.|version|karaoke|\bmr\b/i

export type ITunesTrack = {
  trackName: string
  artistName: string
  trackTimeMillis?: number
  trackViewUrl: string
}

type Cached = { url: string | null; at: number }

/** 歌名、歌手、長度三個訊號打分；只有歌名對上不算，長度差 1 秒內的第一筆可以單獨成立。同分取前面的。 */
export function pickTrack(song: Song, tracks: ITunesTrack[]): ITunesTrack | null {
  const names = aliasesOf(song.name, songNameKey)
  const aliases = song.artists.flatMap(artist => artistAliases(artist.name))
  const wanted = song.name.toLowerCase()
  let best: { track: ITunesTrack; score: number; delta: number } | null = null

  for (const [index, track] of tracks.entries()) {
    const variant = track.trackName.match(VARIANT)?.[0]
    if (variant && !wanted.includes(variant.toLowerCase())) continue

    const title = names.includes(songNameKey(track.trackName))
    const artist = matchesArtist(aliases, track.artistName)
    const delta =
      song.durationSec != null && track.trackTimeMillis != null
        ? Math.abs(track.trackTimeMillis / 1000 - song.durationSec)
        : Infinity
    const duration = delta <= 1
    const score = (title ? 3 : 0) + (artist ? 2 : 0) + (duration ? 3 : 0)
    const accepted = score >= 5 || (index === 0 && delta <= 1)
    if (!accepted) continue
    if (!best || score > best.score || (score === best.score && delta < best.delta)) {
      best = { track, score, delta }
    }
  }

  return best?.track ?? null
}

/** 「아일릿(ILLIT)」「연애의 조건 (Love Options)」括號裡外各算一個名字。 */
function aliasesOf(name: string, key: (text: string) => string): string[] {
  const inner = [...name.matchAll(/[([{]([^)\]}]+)[)\]}]/g)].map(match => match[1])
  return [name, ...inner].map(key).filter(text => text.length >= 2)
}

function artistAliases(name: string): string[] {
  return aliasesOf(name, artistKey)
}

function matchesArtist(aliases: string[], artistName: string): boolean {
  const key = artistKey(artistName)
  if (key.length < 2) return false
  return aliases.some(alias => key.includes(alias) || alias.includes(key))
}

export async function appleMusicUrl(song: Song): Promise<string | null> {
  const storageKey = `applemusic:v1:${song.fullId}`
  const cached = Storage.get<Cached>(storageKey)
  if (cached && Date.now() - cached.at < (cached.url ? HIT_TTL : MISS_TTL)) return cached.url

  const term = encodeURIComponent(shortQuery(song))
  const response = await fetch(
    `https://itunes.apple.com/search?term=${term}&country=${STOREFRONT}&entity=song&limit=10`
  )
  const json: { results?: ITunesTrack[] } = await response.json()
  const url = pickTrack(song, json.results ?? [])?.trackViewUrl ?? null
  Storage.set<Cached>(storageKey, { url, at: Date.now() })
  return url
}
