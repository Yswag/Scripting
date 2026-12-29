import { AbortController } from "scripting"
import { isAbortError } from "../async"
import type { MediaRef } from "../catalog"
import { downloadMedia, type DownloadContext, type DownloadProgress, type DownloadWarning, type LyricsFileResult, type SkipReason } from "../download"
import type { AudioQuality } from "../hls"
import type { LyricsFormat } from "../lyrics"

export type QueueStatus =
  | "queued"
  | "preparing"
  | "downloading"
  | "finalizing"
  | "done"
  | "skipped"
  | "failed"
  | "cancelled"
  | "unsupported"

export interface QueueItem {
  readonly id: string
  readonly media: MediaRef
  readonly status: QueueStatus
  readonly progress: DownloadProgress | null
  readonly path: string | null
  readonly size: number | null
  readonly skipReason: SkipReason | null
  readonly message: string | null
  readonly warnings: DownloadWarning[]
  readonly lyricsFile: LyricsFileResult | null
  readonly substituteAlbum: string | null
}

export interface QueueSettings {
  concurrency?: number
  quality?: AudioQuality
  embeddedLyrics?: LyricsFormat | null
  lyricsFile?: LyricsFormat | null
  overwrite?: boolean
}

export type SavedListener = (path: string, media: MediaRef) => Promise<void>

export interface DownloadQueueOptions extends QueueSettings {
  context: () => DownloadContext
  onSaved?: SavedListener
}

export type QueueListener = (items: QueueItem[]) => void
export type QueueItemListener = (item: QueueItem) => void

export interface AddOptions {
  overwrite?: boolean
  quality?: AudioQuality
}

export interface DownloadQueue {
  add(media: MediaRef[], options?: AddOptions): QueueItem[]
  items(): QueueItem[]
  cancel(id: string): void
  cancelAll(): void
  retry(id: string, options?: AddOptions): void
  remove(ids: string[]): void
  clearFinished(): void
  configure(settings: QueueSettings): void
  subscribe(listener: QueueListener): () => void
  subscribeItem(id: string, listener: QueueItemListener): () => void
  idle(): Promise<void>
  close(): Promise<void>
}

const ACTIVE: ReadonlySet<QueueStatus> = new Set(["preparing", "downloading", "finalizing"])
const PROGRESS_INTERVAL = 100
const FINISHED: ReadonlySet<QueueStatus> = new Set(["done", "skipped", "failed", "cancelled", "unsupported"])

function statusFor(progress: DownloadProgress): QueueStatus {
  if (progress.phase === "prepare") return "preparing"
  if (progress.phase === "finalize") return "finalizing"
  return "downloading"
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function concurrencyOf(settings: QueueSettings): number {
  const concurrency = settings.concurrency ?? 2
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error("queue: concurrency must be a positive integer")
  return concurrency
}

export function createDownloadQueue({ context, onSaved, ...initial }: DownloadQueueOptions): DownloadQueue {
  let settings: QueueSettings = initial
  let concurrency = concurrencyOf(settings)
  const order: string[] = []
  const entries = new Map<string, QueueItem>()
  const overwriting = new Set<string>()
  const qualities = new Map<string, AudioQuality>()
  const controllers = new Map<string, AbortController>()
  const listeners = new Set<QueueListener>()
  const itemListeners = new Map<string, Set<QueueItemListener>>()
  const pendingProgress = new Set<string>()
  let progressTimer: number | null = null
  const idleWaiters: Array<() => void> = []
  let sequence = 0
  let closed = false

  const snapshot = (): QueueItem[] => order.map(id => entries.get(id) as QueueItem)

  const emit = (): void => {
    const items = snapshot()
    for (const listener of listeners) {
      try { listener(items) } catch {}
    }
    if (controllers.size === 0 && !items.some(item => item.status === "queued")) {
      for (const resolve of idleWaiters.splice(0)) resolve()
    }
  }

  const notifyItem = (id: string): void => {
    const item = entries.get(id)
    if (item === undefined) return
    for (const listener of itemListeners.get(id) ?? []) {
      try { listener(item) } catch {}
    }
  }

  const flushProgress = (): void => {
    progressTimer = null
    const ids = [...pendingProgress]
    pendingProgress.clear()
    for (const id of ids) notifyItem(id)
  }

  const update = (id: string, patch: Partial<QueueItem>): void => {
    const current = entries.get(id)
    if (current === undefined) return
    entries.set(id, { ...current, ...patch })
    pendingProgress.delete(id)
    notifyItem(id)
    emit()
  }

  const reportProgress = (id: string, progress: DownloadProgress): void => {
    const current = entries.get(id)
    if (current === undefined) return
    const status = statusFor(progress)
    if (status !== current.status) {
      update(id, { status, progress })
      return
    }
    entries.set(id, { ...current, progress })
    pendingProgress.add(id)
    if (progressTimer === null) progressTimer = setTimeout(flushProgress, PROGRESS_INTERVAL)
  }

  const run = async (id: string): Promise<void> => {
    const item = entries.get(id) as QueueItem
    const controller = new AbortController()
    controllers.set(id, controller)
    update(id, { status: "preparing", progress: null, message: null, warnings: [], skipReason: null, lyricsFile: null, substituteAlbum: null })
    try {
      const result = await downloadMedia(context(), item.media, {
        quality: qualities.get(id) ?? settings.quality,
        embeddedLyrics: settings.embeddedLyrics,
        lyricsFile: settings.lyricsFile,
        overwrite: settings.overwrite === true || overwriting.has(id),
        signal: controller.signal,
        onProgress: (progress: DownloadProgress) => {
          if (!controller.signal.aborted) reportProgress(id, progress)
        },
      })
      if (result.status !== "unsupported" && result.path !== null) await onSaved?.(result.path, item.media).catch(() => {})
      if (result.status === "done") update(id, { status: "done", path: result.path, size: result.size, warnings: result.warnings, lyricsFile: result.lyricsFile, substituteAlbum: result.substituteAlbum ?? null })
      else if (result.status === "skipped") update(id, { status: "skipped", path: result.path, skipReason: result.reason, message: result.message, lyricsFile: result.lyricsFile })
      else update(id, { status: "unsupported", message: result.message })
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) update(id, { status: "cancelled", progress: null })
      else update(id, { status: "failed", progress: null, message: errorMessage(error) })
    } finally {
      controllers.delete(id)
      pump()
    }
  }

  const pump = (): void => {
    if (closed) return
    for (const id of order) {
      if (controllers.size >= concurrency) break
      if (entries.get(id)?.status === "queued") void run(id)
    }
    emit()
  }

  const cancel = (id: string): void => {
    const item = entries.get(id)
    if (item === undefined) return
    if (item.status === "queued") update(id, { status: "cancelled" })
    else if (ACTIVE.has(item.status)) controllers.get(id)?.abort()
  }

  const cancelAll = (): void => {
    for (const id of order) cancel(id)
  }

  const remove = (ids: string[]): void => {
    const wanted = new Set(ids)
    for (let index = order.length - 1; index >= 0; index -= 1) {
      const id = order[index]
      if (!wanted.has(id) || !FINISHED.has((entries.get(id) as QueueItem).status)) continue
      order.splice(index, 1)
      entries.delete(id)
      itemListeners.delete(id)
      overwriting.delete(id)
      qualities.delete(id)
    }
    emit()
  }

  const idle = (): Promise<void> => {
    if (controllers.size === 0 && !snapshot().some(item => item.status === "queued")) return Promise.resolve()
    return new Promise(resolve => idleWaiters.push(resolve))
  }

  return {
    cancel,
    cancelAll,
    idle,
    remove,
    clearFinished: () => remove([...order]),

    add(media: MediaRef[], options: AddOptions = {}): QueueItem[] {
      if (closed) throw new Error("queue: closed")
      const added: QueueItem[] = media.map(ref => {
        sequence += 1
        const item: QueueItem = { id: `q${sequence}`, media: ref, status: "queued", progress: null, path: null, size: null, skipReason: null, message: null, warnings: [], lyricsFile: null, substituteAlbum: null }
        order.push(item.id)
        entries.set(item.id, item)
        if (options.overwrite === true) overwriting.add(item.id)
        if (options.quality !== undefined) qualities.set(item.id, options.quality)
        return item
      })
      pump()
      return added
    },

    items: snapshot,

    retry(id: string, options: AddOptions = {}): void {
      const item = entries.get(id)
      if (item === undefined || (item.status !== "failed" && item.status !== "cancelled")) return
      if (options.quality !== undefined) qualities.set(id, options.quality)
      update(id, { status: "queued", progress: null, message: null })
      pump()
    },

    configure(next: QueueSettings): void {
      const merged: QueueSettings = { ...settings, ...next }
      concurrency = concurrencyOf(merged)
      settings = merged
      pump()
    },

    subscribeItem(id: string, listener: QueueItemListener): () => void {
      const current = entries.get(id)
      if (current === undefined) return () => {}
      const group = itemListeners.get(id) ?? new Set<QueueItemListener>()
      itemListeners.set(id, group)
      group.add(listener)
      listener(current)
      return () => {
        group.delete(listener)
        if (group.size === 0 && itemListeners.get(id) === group) itemListeners.delete(id)
      }
    },

    subscribe(listener: QueueListener): () => void {
      listeners.add(listener)
      listener(snapshot())
      return () => {
        listeners.delete(listener)
      }
    },

    async close(): Promise<void> {
      cancelAll()
      await idle()
      closed = true
      if (progressTimer !== null) clearTimeout(progressTimer)
      progressTimer = null
      listeners.clear()
      itemListeners.clear()
    },
  }
}
