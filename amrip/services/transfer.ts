import type { AbortSignal } from "scripting"
import { abortError, once, throwIfAborted } from "./async"
import { removeIfPresent } from "./files"

const QUEUE: DownloadManager.ConfigurationOptions & { identifier: string } = {
  identifier: "amrip-direct",
  mode: "foreground",
  maxConcurrentTasks: 2,
  allowsCellularAccess: true,
  timeoutIntervalForRequest: 60,
}

const POLL_MS = 250
const RESUME_CHECK_MS = 2000

const queue = once(async (): Promise<DownloadManager.Queue> => {
  const handle = await DownloadManager.open(QUEUE)
  try {
    await handle.cancelAll()
    await handle.removeAll({ deleteFile: true })
    await handle.clearCache()
  } catch {}
  return handle
})

export interface TransferOptions {
  headers?: Record<string, string>
  signal?: AbortSignal
  onProgress?: (completed: number, total: number | null) => void
}

async function discard(task: DownloadManager.Task, deleteFile: boolean): Promise<void> {
  try { await task.cancel() } catch {}
  try { await task.remove({ deleteFile }) } catch {}
}

export async function downloadFile(url: string, destination: string, options: TransferOptions = {}): Promise<string> {
  const { signal } = options
  throwIfAborted(signal)
  removeIfPresent(destination)
  const handle = await queue.get()
  const stale = await handle.getTaskByURL(url)
  if (stale !== null) await discard(stale, false)
  const task = await handle.download({ url, destination, headers: options.headers })
  let latest: DownloadManager.Progress | null = null
  let delivered: DownloadManager.Progress | null = null
  let sinceResumeCheck = 0
  task.onProgress = progress => {
    latest = progress
  }
  const timer = setInterval(() => {
    if (latest !== null && latest !== delivered) {
      delivered = latest
      options.onProgress?.(latest.completedBytes, latest.totalBytes)
    }
    sinceResumeCheck += POLL_MS
    if (sinceResumeCheck >= RESUME_CHECK_MS) {
      sinceResumeCheck = 0
      void task.getSnapshot().then(snapshot => {
        if (snapshot.state === "suspended") return task.resume()
      }).catch(() => {})
    }
  }, POLL_MS)
  const onAbort = (): void => {
    void discard(task, true)
  }
  signal?.addEventListener("abort", onAbort)
  try {
    const path = await task.waitUntilFinished()
    throwIfAborted(signal)
    await task.remove({ deleteFile: false })
    return path
  } catch (error) {
    await discard(task, true)
    removeIfPresent(destination)
    if (signal?.aborted) throw abortError(signal)
    throw error
  } finally {
    clearInterval(timer)
    task.onProgress = null
    signal?.removeEventListener("abort", onAbort)
  }
}
