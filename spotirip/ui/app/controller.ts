import { AppEvents, useEffect, useState, type ScenePhase } from "scripting"
import { DownloadQueue } from "../../services/queue"
import type { QueueItem } from "../../services/queue"
import { clearStreamCache, createPlayback } from "../../services/playback"
import type { Playback } from "../../services/playback"
import { scanSavedTracks, type SavedTrack } from "../downloads/saved"
import { clearLibraryCache } from "../shared/data"
import { withoutActiveEntries } from "../shared/download-status"
import { createDownloadGate, type DownloadGate, type DownloadInputs } from "./pending-downloads"
import { clearAccount, loadAccount, openStoredSession, saveAccount } from "../../services/credentials"
import { loadSettings, resolveOutputDirectory, saveSettings } from "../../services/settings"
import type { Settings } from "../../services/settings"
import {
  accesspointDeviceLogin,
  bytesToHex,
  openAnonymousSession,
  pollDeviceToken,
  randomBytes,
  requestDeviceCode,
} from "../../services/spotify"
import type { DeviceCode, SpotifySession } from "../../services/spotify"
import {
  disposeDeriveWorker,
  installPlayplayPack,
  playplayStatus,
  restoreBuiltinPlayplay,
} from "../../services/playplay"
import type { PlayplayStatus } from "../../services/playplay"

export interface AppState {
  signedIn: boolean
  username: string
  queue: QueueItem[]
  saved: SavedTrack[]
  outputDirectory: string | null
  settings: Settings
  playplay: PlayplayStatus
}

export interface AppController {
  state(): AppState
  subscribe(listener: (state: AppState) => void): () => void
  session(): Promise<SpotifySession>
  userSession(): Promise<SpotifySession | null>
  playback(): Playback
  settings(): Settings
  configure(patch: Partial<Settings>): AppState
  enqueue(inputs: DownloadInputs): boolean
  discardPendingDownloads(): void
  cancel(id: string): void
  cancelAll(): void
  retry(id: string): void
  remove(id: string): void
  clearFinished(): void
  refreshSaved(): void
  startLogin(): Promise<DeviceCode>
  pollLogin(device: DeviceCode, onPending?: () => void): Promise<void>
  logout(): void
  importPlayplay(zipPath: string): Promise<void>
  restorePlayplay(): void
  refreshPlayplay(): void
  close(): void
}

const INITIAL_SCAN_DELAY_MS: number = 300
const OUTPUT_RETRY_MS: number = 500
const OUTPUT_RETRIES: number = 10

function completedCount(items: QueueItem[]): number {
  return items.filter((item: QueueItem): boolean => item.status === "done" || item.status === "skipped").length
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createAppController(): AppController {
  let settings: Settings = loadSettings()
  const account = loadAccount()
  let state: AppState = {
    signedIn: account !== null,
    username: account !== null ? account.username : "",
    queue: [],
    saved: [],
    outputDirectory: resolveOutputDirectory(settings),
    settings,
    playplay: playplayStatus(),
  }
  const listeners = new Set<(state: AppState) => void>()
  const notify = (): void => {
    for (const listener of Array.from(listeners)) listener(state)
  }
  const update = (patch: Partial<AppState>): void => {
    state = { ...state, ...patch }
    notify()
  }

  let userSession: SpotifySession | null = null
  let userOpening: Promise<SpotifySession | null> | null = null
  const openUser = async (): Promise<SpotifySession | null> => {
    if (userSession !== null) return userSession
    if (loadAccount() === null) return null
    if (userOpening === null) {
      userOpening = openStoredSession().then((session: SpotifySession | null): SpotifySession | null => {
        userSession = session
        if (session !== null) update({ signedIn: true, username: session.username })
        return session
      }).catch((error: unknown): never => {
        userOpening = null
        throw error
      })
    }
    return userOpening
  }

  let anonymousSession: SpotifySession | null = null
  let anonymousOpening: Promise<SpotifySession> | null = null
  const openAnonymous = (): Promise<SpotifySession> => {
    if (anonymousSession !== null) return Promise.resolve(anonymousSession)
    if (anonymousOpening === null) {
      anonymousOpening = openAnonymousSession().then((session: SpotifySession): SpotifySession => {
        anonymousSession = session
        return session
      }).catch((error: unknown): never => {
        anonymousOpening = null
        throw error
      })
    }
    return anonymousOpening
  }

  const scanOutput = (): Pick<AppState, "saved" | "outputDirectory"> => {
    const outputDirectory: string | null = resolveOutputDirectory(settings)
    return { outputDirectory, saved: outputDirectory !== null ? scanSavedTracks(outputDirectory) : [] }
  }

  const queue: DownloadQueue = new DownloadQueue({
    sessionProvider: async (): Promise<SpotifySession> => {
      const session: SpotifySession | null = await openUser()
      if (session === null) throw new Error("請先登入 Spotify")
      return session
    },
    settings: (): Settings => settings,
    onIdle: (): void => { disposeDeriveWorker() },
  })
  queue.subscribe((): void => {
    const items: QueueItem[] = queue.snapshot()
    const finishedMore: boolean = completedCount(items) > completedCount(state.queue)
    update(finishedMore ? { queue: items, ...scanOutput() } : { queue: items })
  })

  const playback: Playback = createPlayback({
    sessionProvider: async (): Promise<SpotifySession> => {
      const session: SpotifySession | null = await openUser()
      if (session === null) throw new Error("請先登入 Spotify")
      return session
    },
  })

  const gate: DownloadGate = createDownloadGate(
    (): boolean => state.signedIn,
    (inputs: DownloadInputs): void => { queue.enqueue(withoutActiveEntries(inputs, state.queue)) },
  )

  const refreshSaved = (): void => { update(scanOutput()) }
  let initialScan = setTimeout((): void => scanUntilAvailable(OUTPUT_RETRIES), INITIAL_SCAN_DELAY_MS)
  const scanUntilAvailable = (retries: number): void => {
    refreshSaved()
    if (state.outputDirectory !== null || retries <= 0) return
    initialScan = setTimeout((): void => scanUntilAvailable(retries - 1), OUTPUT_RETRY_MS)
  }

  const onScenePhase = (phase: ScenePhase): void => {
    if (phase === "background") disposeDeriveWorker()
    if (phase === "active" && resolveOutputDirectory(settings) !== state.outputDirectory) refreshSaved()
  }
  AppEvents.scenePhase.addListener(onScenePhase)

  return {
    state: (): AppState => state,
    subscribe: (listener: (state: AppState) => void): (() => void) => {
      listeners.add(listener)
      return (): void => { listeners.delete(listener) }
    },
    session: async (): Promise<SpotifySession> => {
      const user: SpotifySession | null = await openUser()
      return user !== null ? user : openAnonymous()
    },
    userSession: openUser,
    playback: (): Playback => playback,
    settings: (): Settings => settings,
    configure: (patch: Partial<Settings>): AppState => {
      const previous: Settings = settings
      settings = saveSettings(patch)
      update({ settings })
      if (settings.outputDirectory !== previous.outputDirectory || settings.outputBookmark !== previous.outputBookmark) refreshSaved()
      queue.poke()
      return state
    },
    enqueue: gate.request,
    discardPendingDownloads: gate.discard,
    cancel: (id: string): void => { queue.cancel(id) },
    cancelAll: (): void => { queue.cancelAll() },
    retry: (id: string): void => { queue.retry(id) },
    remove: (id: string): void => { queue.remove(id) },
    clearFinished: (): void => { queue.clearFinished() },
    refreshSaved,
    startLogin: (): Promise<DeviceCode> => requestDeviceCode(),
    pollLogin: async (device: DeviceCode, onPending?: () => void): Promise<void> => {
      const token = await pollDeviceToken(device, onPending)
      const deviceId: string = bytesToHex(randomBytes(16))
      const result = await accesspointDeviceLogin(token.accessToken, deviceId)
      saveAccount({ username: result.username, deviceId, credential: result.credentials })
      clearLibraryCache()
      userSession = null
      userOpening = null
      const session: SpotifySession | null = await openUser()
      if (session === null) throw new Error("無法開啟工作階段")
      update({ signedIn: true, username: result.username })
      gate.resume()
    },
    logout: (): void => {
      gate.discard()
      playback.close()
      clearStreamCache()
      clearAccount()
      clearLibraryCache()
      userSession = null
      userOpening = null
      update({ signedIn: false, username: "" })
    },
    importPlayplay: async (zipPath: string): Promise<void> => {
      await installPlayplayPack(zipPath)
      update({ playplay: playplayStatus() })
    },
    restorePlayplay: (): void => {
      restoreBuiltinPlayplay()
      update({ playplay: playplayStatus() })
    },
    refreshPlayplay: (): void => { update({ playplay: playplayStatus() }) },
    close: (): void => {
      clearTimeout(initialScan)
      queue.cancelAll()
      playback.close()
      disposeDeriveWorker()
      try { AppEvents.scenePhase.removeListener(onScenePhase) } catch {}
    },
  }
}

export function useAppState(app: AppController): AppState {
  const [state, setState] = useState<AppState>(app.state())
  useEffect(() => {
    setState(app.state())
    return app.subscribe(setState)
  }, [])
  return state
}

export function errorText(error: unknown): string {
  return messageOf(error)
}
