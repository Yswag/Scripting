import type { PlaybackBackend } from "../../types/index"
import { reportError } from "../../services/errors"
import { readDraftStore, runtime } from "./store"

export interface StreamSource {
  url: string
  backend: PlaybackBackend
  headers?: Record<string, string>
  isLive?: boolean
}

const START_LIMIT_MS: number = 10_000
const START_POLL_MS: number = 500
const START_ADVANCE_SECONDS: number = 0.3
const NATIVE_HLS_START_SECONDS: number = 0.01

function nativeStartTime({ url, isLive }: StreamSource): number | undefined {
  return !isLive && /\.m3u8(\?|$)/.test(url) ? NATIVE_HLS_START_SECONDS : undefined
}

export function resetBackendFallback(): void {
  runtime.systemRetried = false
  runtime.systemFailed = false
}

export async function openStream(
  ctrl: VideoPlaybackController,
  source: StreamSource,
  isStale: () => boolean,
): Promise<void> {
  const { url, backend, headers } = source
  if (backend === "system" && !runtime.systemFailed) {
    runtime.activeBackend = "system"
    try {
      await ctrl.open(url, { backend: "system" })
      return
    } catch (error) {
      if (isStale()) throw error
      reportError("player", "system.open", error)
      runtime.systemFailed = true
    }
  }
  runtime.activeBackend = "native"
  await ctrl.open(url, { backend: "native", headers, startTime: nativeStartTime(source) })
}

export function takeSystemRecovery(): boolean {
  if (runtime.activeBackend !== "system" || runtime.systemFailed) return false
  if (runtime.systemRetried) runtime.systemFailed = true
  runtime.systemRetried = true
  return true
}

export async function watchSystemStart(
  ctrl: VideoPlaybackController,
  isStale: () => boolean,
  recover: (resume: boolean) => Promise<void>,
): Promise<void> {
  if (runtime.activeBackend !== "system") return
  let from: number = ctrl.position
  let waitedMs: number = 0
  while (waitedMs < START_LIMIT_MS) {
    await new Promise<void>((resolve: () => void): void => {
      setTimeout(resolve, START_POLL_MS)
    })
    if (isStale() || readDraftStore().status === "paused" || readDraftStore().status === "error") return
    if (runtime.seekPendingCount > 0) {
      from = ctrl.position
      waitedMs = 0
      continue
    }
    if (Math.abs(ctrl.position - from) > START_ADVANCE_SECONDS) return
    if (runtime.inForeground) waitedMs += START_POLL_MS
  }
  runtime.systemFailed = true
  reportError("player", "system.start", new Error("system 後端沒有開始播放"))
  await recover(true)
}
