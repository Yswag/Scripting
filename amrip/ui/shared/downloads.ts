import { useEffect, useMemo, useState } from "scripting"
import type { MediaRef } from "../../services/catalog"
import type { LibraryTrack } from "../../services/library"
import { mediaKey, mediaKeys } from "../../services/media-key"
import type { QueueItem } from "../../services/queue"
import type { AppController } from "../app/controller"
import { fractionOf, stageOf, useLiveItem, useQueueItems, type Stage } from "./queue"

export interface MediaDownload {
  stage: Stage
  item: QueueItem | null
}

export interface LiveDownload {
  stage: Stage | null
  itemId: string | null
  fraction: number
}

export type DownloadIndex = (media: MediaRef) => MediaDownload | null

const NONE: LiveDownload = { stage: null, itemId: null, fraction: 0 }

export function isRunningStage(stage: Stage | null): boolean {
  return stage === "waiting" || stage === "active"
}

export function downloadOf(item: QueueItem | null, saved: boolean | null): MediaDownload | null {
  const stage = item === null ? null : stageOf(item)
  if (stage !== null && isRunningStage(stage)) return { stage, item }
  if (saved === true) return { stage: "done", item: null }
  if (stage === null || (stage === "done" && saved === false)) return null
  return { stage, item }
}

export function downloadIndex(items: QueueItem[], tracks: LibraryTrack[] | null): DownloadIndex {
  const queued = new Map(items.map(item => [mediaKey(item.media), item]))
  const saved = tracks === null ? null : new Set(tracks.flatMap(track => track.keys))
  return media => downloadOf(queued.get(mediaKey(media)) ?? null, saved === null ? null : mediaKeys(media).some(key => saved.has(key)))
}

export function useLibraryTracks(app: AppController): LibraryTrack[] | null {
  const [tracks, setTracks] = useState<LibraryTrack[] | null>(null)
  useEffect(() => {
    let detach: (() => void) | null = null
    let disposed = false
    app.library().then(library => {
      if (!disposed) detach = library.subscribe(setTracks)
    }).catch(() => {})
    return () => {
      disposed = true
      detach?.()
    }
  }, [])
  return tracks
}

export function useDownloadIndex(app: AppController): DownloadIndex {
  const items = useQueueItems(app)
  const tracks = useLibraryTracks(app)
  return useMemo(() => downloadIndex(items, tracks), [items, tracks])
}

export function useLiveDownload(app: AppController, download: MediaDownload | null): LiveDownload {
  const live = useLiveItem(app, download?.item ?? null)
  if (download === null) return NONE
  if (live === null) return { stage: download.stage, itemId: null, fraction: 0 }
  return { stage: stageOf(live), itemId: live.id, fraction: fractionOf(live) }
}
