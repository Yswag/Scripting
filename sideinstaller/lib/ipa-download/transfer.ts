import { AppEvents, type ScenePhase } from "scripting"
import { RandomAccessFile, fileSize } from "../util"
import { archiveNameOf } from "./address"

export type ArchiveTransferProblem = "cancelled" | "http" | "notArchive"

export class ArchiveTransferError extends Error {
  readonly problem: ArchiveTransferProblem
  readonly status: number

  constructor(problem: ArchiveTransferProblem, status: number = 0) {
    super(problem)
    this.name = "ArchiveTransferError"
    this.problem = problem
    this.status = status
  }
}

export interface ArchiveProgress {
  bytes: number
  fraction: number | null
}

export interface DownloadedArchive {
  path: string
  bytes: number
  name: string
}

export interface ArchiveTransfer {
  finished: Promise<DownloadedArchive>
  cancel(): void
}

type QueueOptions = DownloadManager.ConfigurationOptions & { identifier: string }

const SEGMENTED: QueueOptions = {
  identifier: "signet-ipa",
  mode: "foreground",
  maxConcurrentTasks: 1,
  maxConnectionsPerTask: 4,
  chunkSize: 4 * 1024 * 1024,
  allowsCellularAccess: true,
}

const WHOLE: QueueOptions = {
  identifier: "signet-ipa-whole",
  mode: "background",
  maxConcurrentTasks: 1,
  allowsCellularAccess: true,
}

class SegmentsRefused extends Error {}

function looksLikeArchive(path: string): boolean {
  if (fileSize(path) < 4) return false
  const file: RandomAccessFile = new RandomAccessFile(path)
  try {
    const head: Uint8Array = file.read(0, 4)
    return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04
  } finally {
    file.close()
  }
}

export function startArchiveTransfer(
  address: string, destination: string, onProgress: (progress: ArchiveProgress) => void,
): ArchiveTransfer {
  let cancelled = false
  let task: DownloadManager.Task | null = null

  const resumeWhenActive = (phase: ScenePhase): void => {
    if (phase !== "active" || task === null || cancelled) return
    const current: DownloadManager.Task = task
    void current.getSnapshot()
      .then(snapshot => snapshot.state === "suspended" ? current.resume() : undefined)
      .catch(() => {})
  }

  const fetchThrough = async (options: QueueOptions): Promise<DownloadedArchive> => {
    const queue: DownloadManager.Queue = await DownloadManager.open(options)
    try {
      await queue.cancelAll()
      await queue.removeAll({ deleteFile: false })
      if (cancelled) throw new ArchiveTransferError("cancelled")
      const started: DownloadManager.Task = await queue.download({ url: address, destination })
      task = started
      started.onProgress = progress => onProgress({ bytes: progress.completedBytes, fraction: progress.fractionCompleted })
      try {
        if (cancelled) await started.cancel()
        const path: string = await started.waitUntilFinished()
        const snapshot: DownloadManager.TaskSnapshot = await started.getSnapshot()
        if (cancelled || !looksLikeArchive(path)) {
          FileManager.removeSync(path)
          throw new ArchiveTransferError(cancelled ? "cancelled" : "notArchive")
        }
        return { path, bytes: fileSize(path), name: archiveNameOf(address, snapshot.responseURL, snapshot.responseHeaders) }
      } catch (error) {
        if (error instanceof ArchiveTransferError) throw error
        if (cancelled) throw new ArchiveTransferError("cancelled")
        const failure: DownloadManager.Failure | null = (await started.getSnapshot().catch(() => null))?.error ?? null
        if (failure?.code === "invalidContentRange") throw new SegmentsRefused(failure.message)
        if (failure?.statusCode !== undefined && failure.statusCode >= 400) throw new ArchiveTransferError("http", failure.statusCode)
        throw failure === null ? error : new Error(failure.message)
      } finally {
        task = null
        started.onProgress = null
        await started.remove({ deleteFile: false }).catch(() => {})
      }
    } finally {
      queue.dispose()
    }
  }

  const run = async (): Promise<DownloadedArchive> => {
    try {
      return await fetchThrough(SEGMENTED)
    } catch (error) {
      if (!(error instanceof SegmentsRefused)) throw error
      return await fetchThrough(WHOLE)
    }
  }

  AppEvents.scenePhase.addListener(resumeWhenActive)
  return {
    finished: run().finally(() => AppEvents.scenePhase.removeListener(resumeWhenActive)),
    cancel: () => {
      cancelled = true
      void task?.cancel().catch(() => {})
    },
  }
}
