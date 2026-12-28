import { AbortController, type AbortSignal } from "scripting"
import { RATE_LIMITED_MESSAGE, downloadTracks, formatWait, isRateLimitedError, waitForPacing } from "../download"
import type { DownloadProgress, DownloadTracksResult, PacingOptions } from "../download"
import { resolveOutputDirectory } from "../settings"
import type { Settings } from "../settings"
import { splitSpotifyLink } from "../spotify"
import type { SpotifySession } from "../spotify"

export type QueueStatus = "pending" | "running" | "done" | "skipped" | "failed" | "cancelled"

export interface QueueEntryInput {
  link: string
  links?: string[]
  title?: string
  subtitle?: string
  imageUrl?: string
  groupKey?: string
  groupTitle?: string
  groupSubtitle?: string
  groupImageUrl?: string
}

export interface QueueItem {
  id: string
  link: string
  links: string[]
  title: string
  subtitle: string
  imageUrl: string
  groupKey: string
  groupTitle: string
  groupSubtitle: string
  groupImageUrl: string
  status: QueueStatus
  stage: string
  done: number
  total: number
  currentLink: string
  succeeded: number
  skipped: number
  failed: number
  paths: string[]
  error: string
  message: string
  addedAt: number
}

export interface DownloadQueueOptions {
  sessionProvider: () => Promise<SpotifySession>
  settings: () => Settings
  onIdle?: () => void
}

const CANCELLED: string = "cancelled"
const OUTPUT_UNAVAILABLE: string = "無法存取輸出目錄，請到設定重新選擇"

function copyItem(item: QueueItem): QueueItem {
  return { ...item, links: item.links.slice(), paths: item.paths.slice() }
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError"
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isSingleTrackTarget(targets: string[]): boolean {
  if (targets.length !== 1) return false
  const parsed = splitSpotifyLink(targets[0])
  return (parsed.kind === "track" || parsed.kind === "episode") && parsed.id !== ""
}

export class DownloadQueue {
  private items: Map<string, QueueItem> = new Map<string, QueueItem>()
  private order: string[] = []
  private listeners: Set<() => void> = new Set<() => void>()
  private controllers: Map<string, AbortController> = new Map<string, AbortController>()
  private stopped: Set<string> = new Set<string>()
  private activeCount: number = 0
  private pacingIndex: number = 0
  private pacingChain: Promise<void> = Promise.resolve()
  private idleWaiters: Array<() => void> = []
  private nextId: number = 1
  private options: DownloadQueueOptions

  constructor(options: DownloadQueueOptions) {
    this.options = options
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return (): void => { this.listeners.delete(listener) }
  }

  private notify(): void {
    for (const listener of Array.from(this.listeners)) {
      try { listener() } catch {}
    }
  }

  snapshot(): QueueItem[] {
    const result: QueueItem[] = []
    for (const id of this.order) {
      const item: QueueItem | undefined = this.items.get(id)
      if (item !== undefined) result.push(copyItem(item))
    }
    return result
  }

  runningCount(): number {
    let count = 0
    for (const item of this.items.values()) if (item.status === "running") count += 1
    return count
  }

  poke(): void {
    this.pump()
  }

  enqueue(inputs: Array<string | QueueEntryInput>): string[] {
    const added: string[] = []
    const now: number = Date.now()
    for (const raw of inputs) {
      const entry: QueueEntryInput = typeof raw === "string" ? { link: raw } : raw
      const link: string = entry.link.trim()
      const explicitLinks: string[] = (entry.links ?? []).map((value: string): string => value.trim()).filter((value: string): boolean => value !== "")
      const targetLinks: string[] = explicitLinks.length > 0 ? explicitLinks : (link !== "" ? [link] : [])
      if (targetLinks.length === 0) continue
      const primaryLink: string = link !== "" ? link : targetLinks[0]
      const id: string = "q" + String(this.nextId) + "-" + String(now)
      this.nextId += 1
      const item: QueueItem = {
        id,
        link: primaryLink,
        links: targetLinks,
        title: entry.title?.trim() ?? "",
        subtitle: entry.subtitle?.trim() ?? "",
        imageUrl: entry.imageUrl?.trim() ?? "",
        groupKey: entry.groupKey?.trim() ?? "",
        groupTitle: entry.groupTitle?.trim() ?? "",
        groupSubtitle: entry.groupSubtitle?.trim() ?? "",
        groupImageUrl: entry.groupImageUrl?.trim() ?? "",
        status: "pending",
        stage: "",
        done: 0,
        total: 0,
        currentLink: primaryLink,
        succeeded: 0,
        skipped: 0,
        failed: 0,
        paths: [],
        error: "",
        message: "",
        addedAt: now,
      }
      this.items.set(id, item)
      this.order.push(id)
      added.push(id)
    }
    if (added.length > 0) {
      this.notify()
      this.pump()
    }
    return added
  }

  cancel(id: string): void {
    const item: QueueItem | undefined = this.items.get(id)
    if (item === undefined) return
    if (item.status === "pending") {
      item.status = "cancelled"
      this.notify()
      this.checkIdle()
      return
    }
    const controller: AbortController | undefined = this.controllers.get(id)
    if (controller !== undefined) controller.abort()
  }

  cancelAll(): void {
    for (const id of this.order) {
      const item: QueueItem | undefined = this.items.get(id)
      if (item === undefined) continue
      if (item.status === "pending") item.status = "cancelled"
      else if (item.status === "running") {
        const controller: AbortController | undefined = this.controllers.get(id)
        if (controller !== undefined) controller.abort()
      }
    }
    this.notify()
    this.checkIdle()
  }

  retry(id: string): void {
    const item: QueueItem | undefined = this.items.get(id)
    if (item === undefined) return
    if (item.status !== "failed" && item.status !== "cancelled") return
    item.status = "pending"
    item.stage = ""
    item.done = 0
    item.total = 0
    item.succeeded = 0
    item.skipped = 0
    item.failed = 0
    item.paths = []
    item.error = ""
    item.message = ""
    this.notify()
    this.pump()
  }

  remove(id: string): void {
    const item: QueueItem | undefined = this.items.get(id)
    if (item === undefined) return
    if (item.status === "running") {
      const controller: AbortController | undefined = this.controllers.get(id)
      if (controller !== undefined) controller.abort()
    }
    this.items.delete(id)
    this.order = this.order.filter((entry: string): boolean => entry !== id)
    this.notify()
    this.checkIdle()
  }

  clearFinished(): void {
    const kept: string[] = []
    for (const id of this.order) {
      const item: QueueItem | undefined = this.items.get(id)
      if (item === undefined) continue
      if (item.status === "done" || item.status === "skipped" || item.status === "failed" || item.status === "cancelled") {
        this.items.delete(id)
      } else {
        kept.push(id)
      }
    }
    this.order = kept
    this.notify()
  }

  waitForIdle(): Promise<void> {
    if (this.activeCount === 0 && this.nextPending() === undefined) return Promise.resolve()
    return new Promise<void>((resolve): void => { this.idleWaiters.push(resolve) })
  }

  private patch(item: QueueItem, patch: Partial<QueueItem>): void {
    Object.assign(item, patch)
  }

  private concurrencyLimit(): number {
    const configured: number = this.options.settings().concurrency
    if (!Number.isInteger(configured)) return 2
    return Math.max(1, Math.min(3, configured))
  }

  private nextPending(): QueueItem | undefined {
    for (const id of this.order) {
      const candidate: QueueItem | undefined = this.items.get(id)
      if (candidate !== undefined && candidate.status === "pending") return candidate
    }
    return undefined
  }

  private checkIdle(): void {
    if (this.activeCount > 0 || this.nextPending() !== undefined) return
    this.pacingIndex = 0
    const waiters: Array<() => void> = this.idleWaiters
    this.idleWaiters = []
    for (const resolve of waiters) resolve()
    try { this.options.onIdle?.() } catch {}
  }

  private outputDirectory(): string {
    const directory: string | null = resolveOutputDirectory(this.options.settings())
    if (directory === null) throw new Error(OUTPUT_UNAVAILABLE)
    return directory
  }

  private stopUnstarted(): void {
    for (const item of this.items.values()) {
      if (item.status === "pending") {
        this.patch(item, { status: "failed", error: RATE_LIMITED_MESSAGE, message: "" })
      } else if (item.status === "running" && (item.stage === "start" || item.stage === "wait")) {
        this.stopped.add(item.id)
        this.controllers.get(item.id)?.abort()
      }
    }
    this.notify()
  }

  private currentPacing(): PacingOptions {
    const settings: Settings = this.options.settings()
    return { enabled: settings.pacingEnabled, plan: settings.pacing }
  }

  private waitQueuePacing(item: QueueItem, signal: AbortSignal): Promise<void> {
    const index: number = this.pacingIndex
    this.pacingIndex += 1
    if (this.currentPacing().enabled === false) return Promise.resolve()
    const task: Promise<void> = this.pacingChain.then((): Promise<void> => waitForPacing(index, {
      ...this.currentPacing(),
      signal,
      onWait: (_label: string, delayMs: number): void => {
        this.patch(item, { stage: "wait", done: 0, total: 0, message: formatWait(delayMs) })
        this.notify()
      },
    }))
    this.pacingChain = task.catch((): void => {})
    return task
  }

  private abortedPatch(item: QueueItem): Partial<QueueItem> {
    return this.stopped.has(item.id)
      ? { status: "failed", error: RATE_LIMITED_MESSAGE, message: "" }
      : { status: "cancelled", message: "" }
  }

  private pump(): void {
    const limit: number = this.concurrencyLimit()
    while (this.activeCount < limit) {
      const next: QueueItem | undefined = this.nextPending()
      if (next === undefined) break
      const controller: AbortController = new AbortController()
      this.controllers.set(next.id, controller)
      this.patch(next, {
        status: "running",
        stage: "start",
        done: 0,
        total: 0,
        currentLink: next.link,
        succeeded: 0,
        skipped: 0,
        failed: 0,
        paths: [],
        error: "",
        message: "",
      })
      this.activeCount += 1
      this.notify()
      void this.runItem(next, controller).finally((): void => {
        this.controllers.delete(next.id)
        this.stopped.delete(next.id)
        this.activeCount -= 1
        this.notify()
        this.pump()
      })
    }
    this.checkIdle()
  }

  private async runItem(item: QueueItem, controller: AbortController): Promise<void> {
    try {
      const targets: string[] = item.links.length > 0 ? item.links : [item.link]
      const singleTrack: boolean = isSingleTrackTarget(targets)
      this.outputDirectory()
      if (singleTrack) {
        await this.waitQueuePacing(item, controller.signal)
      }
      if (controller.signal.aborted) {
        this.patch(item, this.abortedPatch(item))
        return
      }
      const session: SpotifySession = await this.options.sessionProvider()
      const settings: Settings = this.options.settings()
      const result: DownloadTracksResult = await downloadTracks(session, targets, {
        outputDirectory: this.outputDirectory(),
        template: settings.template,
        quality: settings.quality,
        onDuplicate: settings.onDuplicate,
        concurrency: singleTrack ? 1 : settings.concurrency,
        pacing: singleTrack ? { enabled: false } : (): PacingOptions => this.currentPacing(),
        signal: controller.signal,
        onProgress: (link: string, progress: DownloadProgress): void => {
          this.patch(item, {
            currentLink: link,
            stage: progress.stage,
            done: progress.done ?? 0,
            total: progress.total ?? 0,
            message: progress.message ?? "",
          })
          this.notify()
        },
        onNotice: (message: string): void => {
          this.patch(item, { message })
          this.notify()
        },
      })
      const succeeded: number = result.results.filter((entry): boolean => entry.error === undefined && entry.skipped !== true).length
      const skipped: number = result.results.filter((entry): boolean => entry.error === undefined && entry.skipped === true).length
      const failed: number = result.results.filter((entry): boolean => entry.error !== undefined).length
      const paths: string[] = result.results
        .map((entry): string | undefined => entry.path)
        .filter((path: string | undefined): path is string => path !== undefined)
      if (controller.signal.aborted) {
        this.patch(item, { ...this.abortedPatch(item), succeeded, skipped, failed, paths })
      } else if (failed > 0 || result.failures.length > 0) {
        const error: string = result.failures.length > 0 ? result.failures.join("\n") : (result.results.find((entry): boolean => entry.error !== undefined)?.error ?? "download failed")
        this.patch(item, { status: "failed", succeeded, skipped, failed, paths, error, message: "" })
        if (result.rateLimited) this.stopUnstarted()
      } else if (succeeded === 0 && skipped > 0) {
        this.patch(item, { status: "skipped", skipped, paths, message: "" })
      } else {
        this.patch(item, { status: "done", succeeded, skipped, paths, message: "" })
      }
    } catch (error) {
      if (controller.signal.aborted || isAbort(error)) {
        this.patch(item, this.abortedPatch(item))
      } else {
        const message: string = messageOf(error)
        this.patch(item, { status: message === CANCELLED ? "cancelled" : "failed", error: message === CANCELLED ? "" : message, message: "" })
        if (isRateLimitedError(error)) this.stopUnstarted()
      }
    }
  }
}
