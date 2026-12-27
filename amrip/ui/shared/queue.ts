import { useEffect, useState } from "scripting"
import type { MediaRef } from "../../services/catalog"
import type { DownloadQueue, QueueItem } from "../../services/queue"
import type { AppController } from "../app/controller"

export type Stage = "waiting" | "active" | "done" | "failed" | "cancelled"

export function stageOf(item: QueueItem): Stage {
  switch (item.status) {
    case "queued": return "waiting"
    case "preparing":
    case "downloading":
    case "finalizing": return "active"
    case "done": return "done"
    case "skipped": return item.skipReason === "exists" ? "done" : "failed"
    case "cancelled": return "cancelled"
    case "failed":
    case "unsupported": return "failed"
  }
}

export function fractionOf(item: QueueItem): number {
  if (item.status === "finalizing") return 1
  const progress = item.progress
  if (item.status !== "downloading" || progress === null || progress.total === null || progress.total === 0) return 0
  return progress.completed / progress.total
}

export function isDownloadable(media: MediaRef): boolean {
  return media.type !== "music-video"
}

function useQueue(app: AppController, attach: (queue: DownloadQueue) => () => void, deps: any[]): void {
  useEffect(() => {
    let detach: (() => void) | null = null
    let disposed = false
    app.engine().then(({ queue }) => {
      if (!disposed) detach = attach(queue)
    }).catch(() => {})
    return () => {
      disposed = true
      detach?.()
    }
  }, deps)
}

export function useQueueItems(app: AppController): QueueItem[] {
  const [items, setItems] = useState<QueueItem[]>([])
  useQueue(app, queue => queue.subscribe(setItems), [])
  return items
}

export function useGroupFraction(app: AppController, items: QueueItem[]): number {
  const [live, setLive] = useState<Record<string, number>>({})
  const active = items.filter(item => stageOf(item) === "active")
  const settled = items.filter(item => !["active", "waiting"].includes(stageOf(item))).length
  useQueue(app, queue => {
    const detach = active.map(item => queue.subscribeItem(item.id, next => setLive(previous => ({ ...previous, [next.id]: fractionOf(next) }))))
    return () => { for (const stop of detach) stop() }
  }, [active.map(item => item.id).join()])
  const partial = active.reduce((sum, item) => sum + (live[item.id] ?? fractionOf(item)), 0)
  return items.length === 0 ? 0 : (settled + partial) / items.length
}

export function useLiveItem(app: AppController, item: QueueItem | null): QueueItem | null {
  const [live, setLive] = useState<QueueItem | null>(item)
  const id = item?.id ?? null
  useQueue(app, queue => id === null ? () => {} : queue.subscribeItem(id, setLive), [id])
  if (item === null) return null
  return live !== null && live.id === item.id && live.status === item.status ? live : item
}
