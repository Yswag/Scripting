import { AppEvents } from "scripting"
import type { ScenePhase } from "scripting"
import { setBiliLineSwitchListener } from "../../services/index"
import { reportError } from "../../services/errors"
import { takeSystemRecovery } from "./openStream"
import { createPipSession } from "./pip/index"
import type { PipDriver, PipSession } from "./pip/index"
import type { LiveWindow, PlaybackStatus } from "./types"
import {
  emitProgress,
  emitStore,
  findChapterAt,
  isLivePlayback,
  mapControllerState,
  patchProgress,
  patchStore,
  readDraftProgress,
  readDraftStore,
  runtime,
  saveCurrentHistory,
  showSkippedToast,
} from "./store"
import { handleSponsorProgress } from "./sponsor"
import { readLiveWindow } from "./liveWindow"

let controllerInstance: VideoPlaybackController | null = null
let pipSession: PipSession | null = null
let resumeOnActive: boolean = false
let audioSessionReady: boolean = false
let resumeRecoveryArmed: boolean = false
let resumeArmedPosition: number = 0
let resumeRecoveryInFlight: boolean = false
let playbackErrorRecovery: ((resume: boolean) => Promise<void>) | null = null

export function setPlaybackErrorRecovery(handler: (resume: boolean) => Promise<void>): void {
  playbackErrorRecovery = handler
}

export function recoverPlayback(resume: boolean, error: unknown): boolean {
  if (resumeRecoveryInFlight) return true
  if (!playbackErrorRecovery) return false
  if (!resumeRecoveryArmed && !takeSystemRecovery()) return false
  resumeRecoveryArmed = false
  resumeRecoveryInFlight = true
  reportError("player", "playback.recover", error)
  void playbackErrorRecovery(resume).finally((): void => {
    resumeRecoveryInFlight = false
  })
  return true
}

function wantsPlayback(status: PlaybackStatus): boolean {
  return status === "playing" || status === "buffering"
}

async function playbackCategorySupported(): Promise<boolean | null> {
  try {
    const categories = await SharedAudioSession.availableCategories
    return categories.includes("playback")
  } catch (error) {
    reportError("player", "audioSession.capabilities", error)
    return null
  }
}

function setAudioUnavailable(unavailable: boolean): void {
  if (readDraftStore().audioUnavailable === unavailable) return
  patchStore({ audioUnavailable: unavailable })
  emitStore()
}

export async function ensureAudioSession(): Promise<void> {
  if (audioSessionReady) return
  try {
    await SharedAudioSession.setCategory("playback", [])
    await SharedAudioSession.setActive(true)
    audioSessionReady = true
    setAudioUnavailable(false)
  } catch (error) {
    reportError("player", "audioSession.configure", error)
    setAudioUnavailable(true)
    if (await playbackCategorySupported()) showSkippedToast("音訊初始化失敗，可能沒有聲音")
  }
}

function createPlayerPip(ctrl: VideoPlaybackController): PipSession {
  return createPipSession(
    ctrl,
    {
      onAvailable: (available: boolean): void => {
        patchStore({ pipAvailable: available })
        emitStore()
      },
      onActive: (active: boolean): void => {
        patchStore({ isPiPActive: active })
        emitStore()
      },
      onRestoreRequested: expandFromMiniPlayer,
      onClosed: (): void => {
        resumeOnActive = false
        try {
          ctrl.pause()
        } catch (error) {
          reportError("player", "pip.closed.pause", error)
        }
        patchStore({ status: "paused" })
        emitStore()
      },
      onError: (message: string): void => showSkippedToast(`子母畫面：${message}`),
    },
    (): boolean => runtime.streamSwitchPending,
  )
}

export function syncPipOnMount(): void {
  const state: VideoPlaybackState | undefined = controllerInstance?.state
  if (state === undefined || state === "idle" || state === "loading") return
  syncPip()
}

function syncPip(): void {
  void pipSession?.sync().catch((error: unknown): void => reportError("player", "pip.sync", error))
}

export function releasePip(): void {
  resumeOnActive = false
  pipSession?.release()
}

export function getPipDriver(): PipDriver | null {
  return pipSession?.driver() ?? null
}

async function resumeAfterBackground(ctrl: VideoPlaybackController): Promise<void> {
  if (!resumeOnActive) return
  resumeOnActive = false
  if (!readDraftStore().currentItem || readDraftStore().status === "paused" || ctrl.state === "playing") return
  try {
    await ctrl.play()
  } catch (error) {
    if (recoverPlayback(true, error)) return
    reportError("player", "resume.play", error)
  }
}

export function applyOverlayVisibility(visible: boolean): void {
  const ctrl: VideoPlaybackController = getPlayerController()
  const store = readDraftStore()
  const isBili: boolean = store.currentItem?.provider === "bili"
  ctrl.subtitlesEnabled = visible && store.selectedSubtitleId !== null
  if (isBili) ctrl.danmakuEnabled = visible && store.danmakuEnabled
}

export function expandFromMiniPlayer(): void {
  if (!readDraftStore().currentItem) return
  patchStore({ presentationMode: "expanded" })
  applyOverlayVisibility(true)
  emitStore()
}

export function getPlayerController(): VideoPlaybackController {
  if (controllerInstance) return controllerInstance
  const ctrl: VideoPlaybackController = new VideoPlaybackController()
  controllerInstance = ctrl
  pipSession = createPlayerPip(ctrl)

  setBiliLineSwitchListener((): void => {
    showSkippedToast("已切換線路")
  })

  SharedAudioSession.addInterruptionListener((type: AudioSessionInterruptionType): void => {
    if (type !== "began") return
    audioSessionReady = false
    const store = readDraftStore()
    if (store.status !== "playing" && ctrl.state !== "playing") return
    try {
      ctrl.pause()
    } catch (error) {
      reportError("player", "interruption.pause", error)
    }
    patchStore({ status: "paused" })
    emitStore()
  })

  ctrl.on("state", (snap: VideoPlaybackSnapshot) => {
    if (runtime.streamSwitchPending) return
    const store = readDraftStore()
    const mapped: PlaybackStatus = mapControllerState(snap.state)
    if (runtime.seekPendingCount > 0 && store.status === "buffering" && (mapped === "paused" || mapped === "ready")) {
      return
    }
    if (mapped === "error" && recoverPlayback(wantsPlayback(store.status), snap.state)) return
    if (mapped === "paused" || mapped === "ended") saveCurrentHistory(true)
    if (store.status !== mapped) {
      patchStore({ status: mapped })
      emitStore()
    }
  })

  AppEvents.scenePhase.addListener((phase: ScenePhase) => {
    runtime.inForeground = phase !== "background"
    if (phase === "active") {
      void resumeAfterBackground(ctrl)
      return
    }
    if (phase !== "background") return
    saveCurrentHistory(true)
    const store = readDraftStore()
    if (store.currentItem) {
      resumeRecoveryArmed = true
      resumeArmedPosition = readDraftProgress().position
    }
    resumeOnActive =
      store.currentItem !== null && runtime.activeBackend === "system" && wantsPlayback(store.status)
    if (store.status !== "playing" || !store.currentItem) return
    if (!store.pipAvailable) return
    const driver: PipDriver | null = getPipDriver()
    if (!driver || driver.startsAutomatically) return
    void driver.start().catch(() => {})
  })

  ctrl.on("ready", (snap: VideoPlaybackSnapshot) => {
    if (typeof snap.duration === "number" && snap.duration > 0) {
      patchProgress({ duration: snap.duration })
      emitProgress()
    }
    syncPip()
  })

  ctrl.on("progress", (snap: VideoPlaybackSnapshot) => {
    if (runtime.streamSwitchPending) return
    const store = readDraftStore()
    const progress = readDraftProgress()
    const pos: number = Number.isFinite(snap.position) ? snap.position : 0
    if (resumeRecoveryArmed && snap.state === "playing" && Math.abs(pos - resumeArmedPosition) > 1) {
      resumeRecoveryArmed = false
    }
    const dur: number =
      typeof snap.duration === "number" && snap.duration > 0
        ? snap.duration
        : progress.duration || store.manifest?.duration || store.currentItem?.duration || 0
    const liveWindow: LiveWindow | null = isLivePlayback() ? readLiveWindow(ctrl) : null

    patchProgress({
      position: pos,
      duration: dur,
      bufferedUntil: Number.isFinite(snap.bufferedUntil) ? snap.bufferedUntil : 0,
      activeChapter: findChapterAt(store.detail?.chapters, pos),
      liveWindow,
    })
    emitProgress()
    if (store.liveSeekable !== (liveWindow !== null)) {
      patchStore({ liveSeekable: liveWindow !== null })
      emitStore()
    }
    saveCurrentHistory(false)
    handleSponsorProgress(ctrl, pos)
  })

  ctrl.on("ended", () => {
    if (runtime.streamSwitchPending) return
    const progress = readDraftProgress()
    if (progress.duration > 0) {
      patchProgress({
        position: progress.duration,
        bufferedUntil: progress.duration,
      })
      emitProgress()
    }
    patchStore({ status: "ended" })
    emitStore()
  })

  ctrl.on("error", (err: { message: string }) => {
    if (runtime.streamSwitchPending) return
    if (recoverPlayback(wantsPlayback(readDraftStore().status), err.message)) return
    patchStore({
      status: "error",
      errorText: err.message || "播放器發生錯誤",
    })
    emitStore()
  })

  return ctrl
}
