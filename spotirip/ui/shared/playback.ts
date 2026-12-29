import { useEffect, useState } from "scripting"
import type { NowPlaying, PlayableTrack, PlaybackStatus, PlayRequest } from "../../services/playback"
import type { SearchItem } from "../../services/spotify"
import type { AppController } from "../app/controller"

export function useNowPlaying(app: AppController): NowPlaying | null {
  const [current, setCurrent] = useState<NowPlaying | null>(null)
  useEffect(() => {
    const playback = app.playback()
    const read = (): void => { setCurrent(playback.current()) }
    const detach = playback.subscribe(read)
    read()
    return detach
  }, [])
  return current
}

export function usePlaybackStatus(app: AppController, link: string): PlaybackStatus | null {
  const [status, setStatus] = useState<PlaybackStatus | null>(null)
  useEffect(() => {
    const playback = app.playback()
    const read = (): void => { setStatus(playback.statusOf(link)) }
    const detach = playback.subscribe(read)
    read()
    return detach
  }, [link])
  return status
}

export function playableFromItem(item: SearchItem): PlayableTrack {
  return {
    link: item.uri,
    title: item.name,
    artist: item.subtitle,
    imageUrl: item.imageUrl,
  }
}

export function trackPlayRequest(items: SearchItem[], leadUri: string): PlayRequest {
  const tracks: PlayableTrack[] = items
    .filter((item: SearchItem): boolean => item.kind === "track" || item.kind === "episode")
    .map(playableFromItem)
  const leadItem: SearchItem | undefined = items.find((item: SearchItem): boolean => item.uri === leadUri)
  const fallback: SearchItem = items.find((item: SearchItem): boolean => item.kind === "track" || item.kind === "episode") ?? items[0]
  const lead: PlayableTrack = playableFromItem(leadItem ?? fallback)
  return {
    source: null,
    lead,
    tracks: async (): Promise<PlayableTrack[]> => tracks,
  }
}

export function localPlayRequest(tracks: PlayableTrack[], lead: PlayableTrack): PlayRequest {
  const listed: PlayableTrack[] = tracks.slice()
  const index: number = listed.findIndex((track: PlayableTrack): boolean => track.link === lead.link)
  const queue: PlayableTrack[] = index >= 0 ? listed : [lead, ...listed]
  return {
    source: null,
    lead,
    tracks: async (): Promise<PlayableTrack[]> => queue,
  }
}

export async function pressPlay(app: AppController, status: PlaybackStatus | null, request: PlayRequest): Promise<void> {
  if (status === "loading") return
  try {
    const playback = app.playback()
    if (status === null) await playback.play(request)
    else await playback.toggle()
  } catch (error) {
    const message: string = error instanceof Error ? error.message : String(error)
    if (message === "請先登入 Spotify") return
    await Dialog.alert({ message, buttonLabel: "關閉" })
  }
}
