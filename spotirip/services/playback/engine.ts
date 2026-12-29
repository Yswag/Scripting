import type { SpotifySession } from "../spotify"
import { canonicalTrackLink } from "../spotify"
import { prepareStream } from "./cache"

export type PlaybackStatus = "loading" | "playing" | "paused"

export interface PlayableTrack {
  link: string
  title: string
  artist: string
  imageUrl: string
  filePath?: string
}

export interface PlayRequest {
  source: string | null
  lead: PlayableTrack
  tracks: () => Promise<PlayableTrack[]>
}

export interface NowPlaying {
  track: PlayableTrack | null
  status: PlaybackStatus | null
  error: string
  hasNext: boolean
}

export interface Playback {
  play(request: PlayRequest): Promise<void>
  toggle(): Promise<void>
  next(): Promise<void>
  current(): NowPlaying | null
  statusOf(link: string): PlaybackStatus | null
  subscribe(listener: () => void): () => void
  close(): void
}

export interface PlaybackOptions {
  sessionProvider: () => Promise<SpotifySession>
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sameLink(left: string, right: string): boolean {
  const a: string = canonicalTrackLink(left)
  const b: string = canonicalTrackLink(right)
  if (a !== "" && b !== "") return a === b
  return left === right
}

export function createPlayback(options: PlaybackOptions): Playback {
  const listeners: Set<() => void> = new Set<() => void>()
  let state: NowPlaying = { track: null, status: null, error: "", hasNext: false }
  let queue: PlayableTrack[] = []
  let position: number = -1
  let turn: number = 0
  let player: AVPlayer | null = null
  let workChain: Promise<void> = Promise.resolve()
  let audioConfigured: boolean = false
  let interruptionResume: boolean = false

  const notify = (): void => {
    for (const listener of [...listeners]) listener()
  }

  const publish = (next: NowPlaying): void => {
    if (
      next.track === state.track &&
      next.status === state.status &&
      next.error === state.error &&
      next.hasNext === state.hasNext
    ) return
    state = next
    notify()
  }

  const patch = (changes: Partial<NowPlaying>): void => {
    publish({ ...state, ...changes })
  }

  const disposePlayer = (): void => {
    if (player === null) return
    const current: AVPlayer = player
    player = null
    current.onReadyToPlay = null
    current.onEnded = null
    current.onError = null
    current.onTimeControlStatusChanged = null
    try { current.stop() } catch {}
    try { current.dispose() } catch {}
  }

  const ensureAudioSession = async (): Promise<void> => {
    if (audioConfigured) return
    audioConfigured = true
    await SharedAudioSession.setCategory("playback", ["mixWithOthers"])
    await SharedAudioSession.setActive(true)
  }

  const onInterruption = (type: AudioSessionInterruptionType): void => {
    if (type === "began") {
      interruptionResume = state.status === "playing"
      if (state.status === "playing" && player !== null) {
        player.pause()
        patch({ status: "paused" })
      }
    } else if (type === "ended") {
      if (interruptionResume && player !== null && state.status === "paused") {
        if (player.play()) patch({ status: "playing" })
      }
      interruptionResume = false
    }
  }
  SharedAudioSession.addInterruptionListener(onInterruption)

  const loadAndPlay = async (track: PlayableTrack, ownTurn: number): Promise<void> => {
    if (ownTurn !== turn) return
    let path: string
    if (track.filePath !== undefined && track.filePath !== "") {
      path = track.filePath
    } else {
      const session: SpotifySession = await options.sessionProvider()
      if (ownTurn !== turn) return
      const prepared = await prepareStream(session, track.link)
      if (ownTurn !== turn) return
      path = prepared.path
    }
    await ensureAudioSession()
    if (ownTurn !== turn) return
    const nextPlayer: AVPlayer = new AVPlayer()
    player = nextPlayer
    let failed = false
    nextPlayer.onError = (message: string): void => {
      if (player !== nextPlayer) return
      failed = true
      patch({ status: "paused", error: message })
    }
    nextPlayer.onEnded = (): void => {
      if (player !== nextPlayer || failed) return
      if (position + 1 < queue.length) {
        const nextTurn: number = ++turn
        void startTrack(position + 1, nextTurn).catch((): void => {})
      } else {
        nextPlayer.currentTime = 0
        patch({ status: "paused" })
      }
    }
    nextPlayer.onTimeControlStatusChanged = (status: TimeControlStatus): void => {
      if (player !== nextPlayer) return
      if (status === TimeControlStatus.playing && state.status !== "playing") patch({ status: "playing" })
      else if (status === TimeControlStatus.paused && state.status === "playing") patch({ status: "paused" })
    }
    if (!nextPlayer.setSource(path)) throw new Error("無法播放音檔")
    if (!nextPlayer.play()) throw new Error("無法播放音檔")
    patch({ status: "playing", error: "" })
  }

  const startTrack = (nextPosition: number, ownTurn: number): Promise<void> => {
    const track: PlayableTrack | undefined = queue[nextPosition]
    if (track === undefined) return Promise.resolve()
    position = nextPosition
    disposePlayer()
    patch({
      track,
      status: "loading",
      error: "",
      hasNext: nextPosition + 1 < queue.length,
    })
    const job: Promise<void> = workChain.then((): Promise<void> => loadAndPlay(track, ownTurn))
    workChain = job.then((): void => undefined, (): void => undefined)
    return job.catch((error: unknown): never => {
      if (ownTurn === turn) patch({ status: "paused", error: messageOf(error) })
      throw error
    })
  }

  return {
    async play(request: PlayRequest): Promise<void> {
      const ownTurn: number = ++turn
      disposePlayer()
      publish({ track: request.lead, status: "loading", error: "", hasNext: false })
      const listed: PlayableTrack[] = await request.tracks()
      if (ownTurn !== turn) return
      let start: number = listed.findIndex((track: PlayableTrack): boolean => sameLink(track.link, request.lead.link))
      if (start < 0) {
        queue = [request.lead, ...listed]
        start = 0
      } else {
        queue = listed.slice()
      }
      position = start
      await startTrack(start, ownTurn)
    },
    async toggle(): Promise<void> {
      if (state.track === null || state.status === "loading") return
      if (player === null) {
        if (position >= 0) await startTrack(position, ++turn)
        return
      }
      if (state.status === "playing") {
        player.pause()
        patch({ status: "paused" })
        return
      }
      if (player.duration > 0 && player.currentTime >= player.duration - 0.05) player.currentTime = 0
      if (player.play()) patch({ status: "playing", error: "" })
    },
    async next(): Promise<void> {
      if (position + 1 >= queue.length) return
      await startTrack(position + 1, ++turn)
    },
    current(): NowPlaying {
      return state
    },
    statusOf(link: string): PlaybackStatus | null {
      const track: PlayableTrack | null = state.track
      if (track === null || state.status === null) return null
      return sameLink(track.link, link) ? state.status : null
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return (): void => { listeners.delete(listener) }
    },
    close(): void {
      turn += 1
      disposePlayer()
      queue = []
      position = -1
      publish({ track: null, status: null, error: "", hasNext: false })
    },
  }
}
