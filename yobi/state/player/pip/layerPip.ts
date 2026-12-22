import { bindDelegate, getClass } from "UIKit"
import { AppEvents, Script } from "scripting"
import type { ScenePhase } from "scripting"
import type { PipDriver, PipEvents } from "./types"

interface NativeObject {
  send: <T = unknown>(selector: string, ...args: unknown[]) => T
}

interface PipControllerClass extends NativeObject {
  alloc: () => { initWithPlayerLayer: (layer: NativeObject) => NativeObject }
}

interface Binding {
  layer: NativeObject
  controller: NativeObject
  unbind: () => void
}

interface PendingStart {
  resolve: () => void
  reject: (error: Error) => void
}

const PLAYER_LAYER: RegExp = /^<AVPlayerLayer:/
const POLL_MS: number = 250
const LAYER_WAIT_MS: number = 10_000
const SETTLE_MS: number = 1000
const POSSIBLE_WAIT_MS: number = 5000
const START_TIMEOUT_MS: number = 4000
const SCAN_SLICE_MS: number = 6

let accessGranted: boolean | null = null

async function ensureAccess(): Promise<boolean> {
  if (accessGranted === null) {
    const granted: readonly string[] = await Script.requestAccess(["objcRuntime"])
    accessGranted = granted.includes("objcRuntime")
  }
  return accessGranted
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve: () => void): void => {
    setTimeout(resolve, ms)
  })
}

function nativeClass<T extends NativeObject = NativeObject>(name: string): T {
  return getClass(name) as unknown as T
}

function toList(value: unknown): NativeObject[] {
  if (!value) return []
  if (Array.isArray(value)) return value as NativeObject[]
  const list: NativeObject = value as NativeObject
  return Array.from(
    { length: list.send<number>("count") },
    (_: unknown, index: number): NativeObject => list.send<NativeObject>("objectAtIndex:", index),
  )
}

function windowLayers(): NativeObject[] {
  const scene: NativeObject | null = nativeClass("UIApplication")
    .send<NativeObject>("sharedApplication")
    .send<NativeObject>("connectedScenes")
    .send<NativeObject | null>("anyObject")
  return toList(scene?.send("windows")).map(
    (window: NativeObject): NativeObject => window.send<NativeObject>("layer"),
  )
}

function isAttached(layer: NativeObject): boolean {
  const windowIds: Set<string> = new Set(
    windowLayers().map((candidate: NativeObject): string => candidate.send<string>("description")),
  )
  let current: NativeObject | null = layer
  while (current) {
    if (windowIds.has(current.send<string>("description"))) return true
    current = current.send<NativeObject | null>("superlayer")
  }
  return false
}

function isPlaying(layer: NativeObject): boolean {
  if (!layer.send<boolean>("isReadyForDisplay")) return false
  return Boolean(layer.send<NativeObject | null>("player")?.send("currentItem"))
}

async function findPlayerLayer(isCurrent: () => boolean): Promise<NativeObject | null> {
  const pending: NativeObject[] = windowLayers()
  let sliceStartedAt: number = Date.now()
  while (pending.length > 0) {
    if (Date.now() - sliceStartedAt >= SCAN_SLICE_MS) {
      await sleep(0)
      if (!isCurrent()) return null
      sliceStartedAt = Date.now()
    }
    const layer: NativeObject = pending.pop()!
    if (PLAYER_LAYER.test(layer.send<string>("description")) && isPlaying(layer)) return layer
    pending.push(...toList(layer.send("sublayers")))
  }
  return null
}

export function createLayerPip(events: PipEvents, isReplacingStream: () => boolean): PipDriver {
  let binding: Binding | null = null
  let pendingStart: PendingStart | null = null
  let refreshSeq: number = 0
  let phase: ScenePhase = "active"
  let stopRequested: boolean = false

  const onScene = (next: ScenePhase): void => {
    phase = next
  }
  AppEvents.scenePhase.addListener(onScene)

  const settleStart = (error?: Error): void => {
    const pending: PendingStart | null = pendingStart
    pendingStart = null
    if (error) pending?.reject(error)
    else pending?.resolve()
  }

  const release = (): void => {
    const current: Binding | null = binding
    binding = null
    if (!current) return
    current.controller.send("setCanStartPictureInPictureAutomaticallyFromInline:", false)
    if (current.controller.send<boolean>("isPictureInPictureActive")) {
      current.controller.send("stopPictureInPicture")
      events.onActive(false)
    }
    current.unbind()
    settleStart(new Error("子母畫面已關閉"))
  }

  const bind = (layer: NativeObject): Binding => {
    const controller: NativeObject = nativeClass<PipControllerClass>("AVPictureInPictureController")
      .alloc()
      .initWithPlayerLayer(layer)
    const handlers: Record<string, (sender: unknown, error?: NativeObject | null) => void> = {
      "pictureInPictureControllerDidStartPictureInPicture:": (): void => {
        stopRequested = false
        settleStart()
        events.onActive(true)
      },
      "pictureInPictureControllerWillStopPictureInPicture:": (): void => {
        if (phase === "background" && !stopRequested && !isReplacingStream()) events.onClosed()
        stopRequested = false
      },
      "pictureInPictureControllerDidStopPictureInPicture:": (): void => events.onActive(false),
      "pictureInPictureController:failedToStartPictureInPictureWithError:": (
        _sender: unknown,
        error?: NativeObject | null,
      ): void => {
        const message: string = error?.send<string>("localizedDescription") ?? "無法開啟"
        if (pendingStart) settleStart(new Error(message))
        else events.onError(message)
      },
    }
    const unbind: () => void = bindDelegate(
      controller as unknown as Parameters<typeof bindDelegate>[0],
      "delegate",
      "AVPictureInPictureControllerDelegate",
      handlers as unknown as Parameters<typeof bindDelegate>[3],
    )
    controller.send("setCanStartPictureInPictureAutomaticallyFromInline:", true)
    return { layer, controller, unbind }
  }

  async function poll<T>(read: () => T | null | Promise<T | null>, timeoutMs: number, seq: number): Promise<T | null> {
    const deadline: number = Date.now() + timeoutMs
    while (seq === refreshSeq) {
      const value: T | null = await read()
      if (value !== null) return value
      if (Date.now() >= deadline) return null
      await sleep(POLL_MS)
    }
    return null
  }

  const refresh = async (): Promise<void> => {
    const seq: number = ++refreshSeq
    if (!(await ensureAccess())) {
      if (seq === refreshSeq) events.onAvailable(false)
      return
    }
    if (seq !== refreshSeq) return
    if (!binding || !isAttached(binding.layer)) {
      release()
      events.onAvailable(false)
      const layer: NativeObject | null = await poll(
        (): Promise<NativeObject | null> => findPlayerLayer((): boolean => seq === refreshSeq),
        LAYER_WAIT_MS,
        seq,
      )
      if (seq !== refreshSeq || !layer) return
      binding = bind(layer)
      await sleep(SETTLE_MS)
    }
    const possible: boolean | null = await poll(
      (): true | null => (binding?.controller.send<boolean>("isPictureInPicturePossible") ? true : null),
      POSSIBLE_WAIT_MS,
      seq,
    )
    if (seq === refreshSeq) events.onAvailable(possible === true)
  }

  return {
    startsAutomatically: true,
    refresh,
    start: (): Promise<void> =>
      new Promise<void>((resolve: () => void, reject: (error: Error) => void): void => {
        if (!binding) {
          reject(new Error("找不到播放畫面"))
          return
        }
        settleStart(new Error("已重新開啟"))
        const pending: PendingStart = { resolve, reject }
        pendingStart = pending
        setTimeout((): void => {
          if (pendingStart === pending) settleStart(new Error("系統沒有回應"))
        }, START_TIMEOUT_MS)
        binding.controller.send("startPictureInPicture")
      }),
    stop: (): void => {
      if (!binding?.controller.send<boolean>("isPictureInPictureActive")) return
      stopRequested = true
      binding.controller.send("stopPictureInPicture")
    },
    dispose: (): void => {
      refreshSeq++
      AppEvents.scenePhase.removeListener(onScene)
      release()
    },
  }
}
