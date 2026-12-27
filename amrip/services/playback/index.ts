import type { AmpReader } from "../apple/amp"
import { sleep } from "../async"
import { mediaRefOf, type MediaRef } from "../catalog"
import { localSongIds } from "../local-version"

export type PlaybackStatus = "loading" | "playing" | "paused"

export type PlaybackTarget = { media: MediaRef } | { source: string }

export interface PlayRequest {
  source: string | null
  lead: MediaRef | null
  tracks: () => Promise<MediaRef[]>
}

export interface NowPlaying {
  media: MediaRef | null
  title: string
  artist: string | null
  status: PlaybackStatus
}

export interface Playback {
  play(request: PlayRequest): Promise<void>
  toggle(): Promise<void>
  next(): Promise<void>
  current(): NowPlaying | null
  statusOf(target: PlaybackTarget): PlaybackStatus | null
  subscribe(listener: () => void): () => void
  close(): void
}

interface State {
  track: string | null
  media: MediaRef | null
  title: string
  artist: string | null
  source: string | null
  status: PlaybackStatus | null
}

export type MusicPlayer = Pick<typeof SystemMusicPlayer,
  "setQueueByStoreIDs" | "prepare" | "play" | "pause" | "stop" | "skipToNextItem" | "getNowPlayingItem" | "getPlaybackState" | "addEventListener" | "removeEventListener">

export class DevicePlaybackError extends Error {
  name = "DevicePlaybackError"
}

export interface PlaybackMemory {
  used(): boolean
  markUsed(): void
}

const USED_KEY = "amrip.playback.used"

const storedMemory: PlaybackMemory = {
  used: () => Storage.get<boolean>(USED_KEY) === true,
  markUsed: () => { Storage.set(USED_KEY, true) },
}

const CHECK_INTERVAL_MS = 100
const READY_TIMEOUT_MS = 3000
const PLAYING_TIMEOUT_MS = 5000

function trackOf(media: MediaRef): string {
  return media.catalogId ?? media.id
}

async function becomes(condition: () => boolean, timeout: number): Promise<boolean> {
  for (let waited = 0; waited < timeout; waited += CHECK_INTERVAL_MS) {
    if (condition()) return true
    await sleep(CHECK_INTERVAL_MS)
  }
  return condition()
}

async function onDevice(work: Promise<void>): Promise<void> {
  try {
    await work
  } catch (error) {
    throw new DevicePlaybackError(error instanceof Error ? error.message : String(error))
  }
}

function stateFor(media: MediaRef | null, source: string | null, status: PlaybackStatus | null): State {
  return { track: media === null ? null : trackOf(media), media, title: media?.title ?? "", artist: media?.artist ?? null, source, status }
}

export function createPlayback(amp: AmpReader, options: { player?: MusicPlayer; memory?: PlaybackMemory } = {}): Playback {
  const { player = SystemMusicPlayer, memory = storedMemory } = options
  const listeners = new Set<() => void>()
  let state: State = stateFor(null, null, null)
  let queue = new Map<string, MediaRef>()
  let queueSource: string | null = null
  const found = new Map<string, MediaRef | null>()
  const looking = new Set<string>()
  let turn = 0
  let attached = false

  const currentStoreId = (): string | null => player.getNowPlayingItem()?.playbackStoreID ?? null

  const currentStatus = (): PlaybackStatus | null => {
    switch (player.getPlaybackState()) {
      case "playing":
      case "seekingForward":
      case "seekingBackward": return "playing"
      case "paused":
      case "interrupted": return "paused"
      case "stopped": return null
    }
  }

  const publish = (next: State): void => {
    if (next.track === state.track && next.media === state.media && next.title === state.title && next.source === state.source && next.status === state.status) return
    state = next
    for (const listener of [...listeners]) listener()
  }

  const lookUp = async (id: string): Promise<void> => {
    if (found.has(id) || looking.has(id)) return
    looking.add(id)
    try {
      const json = await amp.get(`/v1/catalog/${await amp.storefront()}/songs/${id}`)
      found.set(id, mediaRefOf(json?.data?.[0]))
    } finally {
      looking.delete(id)
    }
    onChange()
  }

  const readPlayer = (): void => {
    const item = player.getNowPlayingItem()
    const id = item?.playbackStoreID ?? null
    const queued = id === null ? undefined : queue.get(id)
    const media = queued ?? (id === null ? undefined : found.get(id))
    if (id !== null && media === undefined) lookUp(id).catch(() => {})
    if (media) publish(stateFor(media, queued === undefined ? null : queueSource, currentStatus()))
    else publish({ track: id, media: null, title: item?.title ?? "", artist: item?.artist ?? null, source: null, status: currentStatus() })
  }

  const onChange = (): void => {
    if (state.status !== "loading") readPlayer()
  }

  const attach = (): void => {
    if (attached) return
    attached = true
    player.addEventListener("nowPlayingItemDidChange", onChange)
    player.addEventListener("playbackStateDidChange", onChange)
  }

  const start = async (request: PlayRequest, isCurrent: () => boolean): Promise<void> => {
    const tracks = await request.tracks()
    if (!isCurrent()) return
    const ids = await localSongIds(amp, tracks)
    if (!isCurrent()) return
    const position = request.lead === null ? ids.findIndex(id => id !== null) : tracks.indexOf(request.lead)
    const first = ids[position] ?? null
    if (first === null) throw new Error("playback: unavailable in this storefront")
    queue = new Map(ids.flatMap((id, index): Array<[string, MediaRef]> => id === null ? [] : [[id, tracks[index]]]))
    queueSource = request.source
    publish(stateFor(tracks[position], request.source, "loading"))
    await player.setQueueByStoreIDs({ storeIDs: ids.filter((id): id is string => id !== null), startItemID: first })
    if (!isCurrent()) return
    await onDevice(player.prepare())
    if (!isCurrent()) return
    const ready = await becomes(() => !isCurrent() || currentStoreId() === first, READY_TIMEOUT_MS)
    if (!isCurrent()) return
    if (ready) {
      await onDevice(player.play())
      const playing = await becomes(() => !isCurrent() || currentStatus() === "playing", PLAYING_TIMEOUT_MS)
      if (!isCurrent()) return
      if (!playing) {
        await player.stop()
        throw new DevicePlaybackError("playback: did not start")
      }
    } else {
      await player.stop()
      throw new DevicePlaybackError("playback: song was not prepared")
    }
    memory.markUsed()
    publish(stateFor(tracks[position], request.source, "playing"))
  }

  if (memory.used()) {
    attach()
    readPlayer()
  }

  return {
    async play(request: PlayRequest): Promise<void> {
      turn += 1
      const own = turn
      const isCurrent = (): boolean => own === turn
      publish(stateFor(request.lead, request.source, "loading"))
      try {
        attach()
        await start(request, isCurrent)
      } catch (error) {
        if (!isCurrent()) return
        readPlayer()
        throw error
      }
    },

    async toggle(): Promise<void> {
      if (state.status === "playing") await player.pause()
      else if (state.status === "paused") await player.play()
    },

    async next(): Promise<void> {
      if (state.status === "playing" || state.status === "paused") await player.skipToNextItem()
    },

    current(): NowPlaying | null {
      return state.status === null ? null : { media: state.media, title: state.title, artist: state.artist, status: state.status }
    },

    statusOf(target: PlaybackTarget): PlaybackStatus | null {
      const matches = "source" in target ? state.source === target.source : state.track === trackOf(target.media)
      return matches ? state.status : null
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    close(): void {
      turn += 1
      listeners.clear()
      if (!attached) return
      player.removeEventListener("nowPlayingItemDidChange", onChange)
      player.removeEventListener("playbackStateDidChange", onChange)
    },
  }
}
