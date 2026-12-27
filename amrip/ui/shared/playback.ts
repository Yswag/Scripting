import { useEffect, useState } from "scripting"
import type { CollectionRef, MediaRef } from "../../services/catalog"
import type { NowPlaying, Playback, PlaybackStatus, PlaybackTarget, PlayRequest } from "../../services/playback"
import { useAppState, type AppController } from "../app/controller"
import { strings } from "../i18n"
import { explainError, isConnectionProblem } from "./errors"

export type { PlaybackStatus }

function isPlayable(media: MediaRef): boolean {
  return media.type === "song" && media.playable && media.catalogId !== null
}

export function usePlaybackEnabled(app: AppController): boolean {
  return useAppState(app).playback
}

export function usePlayable(app: AppController): (media: MediaRef) => boolean {
  const enabled = usePlaybackEnabled(app)
  return media => enabled && isPlayable(media)
}

export function sourceOf(collection: CollectionRef): string {
  return `${collection.type}:${collection.id}`
}

export function songRequest(media: MediaRef): PlayRequest {
  return { source: null, lead: media, tracks: async () => [media] }
}

export function collectionRequest(app: AppController, collection: CollectionRef): PlayRequest {
  return { source: sourceOf(collection), lead: null, tracks: async () => (await (await app.engine()).catalog.open(collection)).items }
}

function useSubscription(app: AppController, read: (playback: Playback) => void, deps: any[]): void {
  useEffect(() => {
    let detach: (() => void) | null = null
    let disposed = false
    app.engine().then(({ playback }) => {
      if (disposed) return
      detach = playback.subscribe(() => read(playback))
      read(playback)
    }).catch(() => {})
    return () => {
      disposed = true
      detach?.()
    }
  }, deps)
}

export function useNowPlaying(app: AppController): NowPlaying | null {
  const [current, setCurrent] = useState<NowPlaying | null>(null)
  useSubscription(app, playback => setCurrent(playback.current()), [])
  return current
}

export function usePlaybackStatus(app: AppController, target: PlaybackTarget): PlaybackStatus | null {
  const enabled = usePlaybackEnabled(app)
  const [status, setStatus] = useState<PlaybackStatus | null>(null)
  const key = "source" in target ? target.source : `${target.media.catalogId ?? target.media.id}`
  useSubscription(app, playback => setStatus(playback.statusOf(target)), [key])
  return enabled ? status : null
}

async function offerDownloadOnly(app: AppController): Promise<void> {
  const t = strings()
  const stop = await Dialog.confirm({ message: t.errors.device, confirmLabel: t.media.stopPlaying, cancelLabel: t.common.close })
  if (stop === true) app.configure({ playback: false })
}

export async function pressPlay(app: AppController, status: PlaybackStatus | null, request: PlayRequest): Promise<void> {
  if (status === "loading") return
  try {
    const { playback } = await app.engine()
    await (status === null ? playback.play(request) : playback.toggle())
  } catch (error) {
    if (error instanceof Error && error.name === "DevicePlaybackError" && !isConnectionProblem(error)) return offerDownloadOnly(app)
    await Dialog.alert({ message: explainError(error), buttonLabel: strings().common.close })
  }
}
