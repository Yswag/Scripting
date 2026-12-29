import { AppEvents, useEffect, useState, type ScenePhase } from "scripting"
import { isSignedIn } from "../../services/credentials"
import type { MediaRef } from "../../services/catalog"
import type { Downloader, StoreLoginError, StoreLoginFailure } from "../../services/downloader"
import type { Library, LibraryOptions } from "../../services/library"
import { mediaKey } from "../../services/media-key"
import { locateOutput } from "../../services/output"
import type { AddOptions, DownloadQueue, QueueItem, QueueSettings } from "../../services/queue"
import { loadSettings, saveSettings, type Language, type Settings } from "../../services/settings"
import type { Shelf } from "../../services/shelf"
import { ampLanguageOf, applyLanguage, currentLanguage } from "../i18n"
import { explainError } from "../shared/errors"
import { askQuality } from "../shared/quality"

export interface AppState {
  signedIn: boolean
  engineError: string | null
  unfinished: number
  region: string | null
  language: Language | null
  playback: boolean
  outputDirectory: string | null
}

const OUTPUT_RETRY_MS = 500
const OUTPUT_RETRIES = 10

export type LoginOutcome =
  | { status: "done" }
  | { status: "cancelled" }
  | { status: "failed"; reason: Exclude<StoreLoginFailure, "cancelled"> | "unavailable"; detail: string | null }

export type CodePrompt = () => Promise<string | null>

export interface AppController {
  state(): AppState
  subscribe(listener: (state: AppState) => void): () => void
  engine(): Promise<Downloader>
  library(): Promise<Library>
  settings(): Settings
  configure(patch: Partial<Settings>): void
  download(media: MediaRef[], options?: AddOptions): void
  cancel(itemId: string): void
  login(email: string, password: string, promptCode: CodePrompt): Promise<LoginOutcome>
  logout(): Promise<void>
  close(): Promise<void>
}

function isLoginError(error: unknown): error is StoreLoginError {
  return error instanceof Error && error.name === "StoreLoginError"
}

function isUnfinished(item: QueueItem): boolean {
  return ["queued", "preparing", "downloading", "finalizing"].includes(item.status)
}

function countUnfinished(items: QueueItem[]): number {
  return items.filter(isUnfinished).length
}

function enqueue(queue: DownloadQueue, media: MediaRef[], options: AddOptions = {}): void {
  const existing = queue.items()
  const fresh: MediaRef[] = []
  for (const ref of media) {
    const previous = existing.filter(item => mediaKey(item.media) === mediaKey(ref)).pop()
    if (previous !== undefined && isUnfinished(previous)) continue
    if (options.overwrite === true) fresh.push(ref)
    else if (previous?.status === "failed" || previous?.status === "cancelled") queue.retry(previous.id, options)
    else fresh.push(ref)
  }
  if (fresh.length > 0) queue.add(fresh, options)
}

export function createAppController(options: { root?: string } = {}): AppController {
  let settings: Settings = loadSettings()
  applyLanguage(settings.language)
  const locate = (): LibraryOptions & { root: string } | null => options.root === undefined ? locateOutput(settings.output) : { root: options.root }
  let state: AppState = { signedIn: isSignedIn(), engineError: null, unfinished: 0, region: settings.region, language: settings.language, playback: settings.playback, outputDirectory: locate()?.root ?? null }
  let opening: Promise<Downloader> | null = null
  let shelving: Promise<Shelf> | null = null
  let outputTimer: number | null = null
  let prompt: CodePrompt | null = null
  const listeners = new Set<(state: AppState) => void>()

  const update = (patch: Partial<AppState>): void => {
    const next: AppState = { ...state, ...patch }
    const changed = next.signedIn !== state.signedIn || next.engineError !== state.engineError || next.unfinished !== state.unfinished || next.region !== state.region || next.language !== state.language || next.playback !== state.playback || next.outputDirectory !== state.outputDirectory
    if (!changed) return
    state = next
    for (const listener of listeners) listener(state)
  }

  const queueSettings = (): QueueSettings => {
    const { region: _region, language: _language, playback: _playback, savedOrder: _savedOrder, output: _output, quality, ...rest } = settings
    return quality === "ask" ? rest : { ...rest, quality }
  }

  const apply = ({ queue, catalog, setLanguage }: Downloader): void => {
    const { region } = settings
    queue.configure(queueSettings())
    catalog.setRegion(region)
    setLanguage(ampLanguageOf(currentLanguage()))
  }

  const openShelf = async (): Promise<Shelf> => {
    const { createShelf } = await import("../../services/shelf")
    const shelf = createShelf()
    await shelf.move(locate())
    shelf.refresh().catch(() => {})
    return shelf
  }

  const syncOutput = (): void => {
    const folder = locate()
    update({ outputDirectory: folder?.root ?? null })
    shelving?.then(async shelf => {
      await shelf.move(folder)
      await shelf.refresh()
    }).catch(() => {})
  }

  const awaitOutput = (retries: number): void => {
    outputTimer = null
    if (state.outputDirectory !== null || retries <= 0) return
    outputTimer = setTimeout(() => {
      syncOutput()
      awaitOutput(retries - 1)
    }, OUTPUT_RETRY_MS)
  }
  awaitOutput(OUTPUT_RETRIES)

  const outputRoot = (): string => {
    const folder = locate()
    if (folder === null) throw new Error("output: folder is not accessible")
    return folder.root
  }

  const library = (): Promise<Library> => {
    if (shelving === null) {
      shelving = openShelf().catch((error: unknown) => {
        shelving = null
        throw error
      })
    }
    return shelving
  }

  const onScenePhase = (phase: ScenePhase): void => {
    if (phase === "active") syncOutput()
  }
  AppEvents.scenePhase.addListener(onScenePhase)

  const open = async (): Promise<Downloader> => {
    const { openDownloader } = await import("../../services/downloader")
    const downloader = await openDownloader({
      ...queueSettings(),
      region: settings.region,
      language: ampLanguageOf(currentLanguage()),
      root: outputRoot,
      onSaved: async (path: string, media: MediaRef) => (await library()).record(path, media),
      promptCode: async () => prompt === null ? null : prompt(),
    })
    apply(downloader)
    downloader.queue.subscribe((items: QueueItem[]) => update({ unfinished: countUnfinished(items) }))
    return downloader
  }

  const engine = (): Promise<Downloader> => {
    if (opening === null) {
      update({ engineError: null })
      opening = open().catch((error: unknown) => {
        opening = null
        update({ engineError: explainError(error) })
        throw error
      })
    }
    return opening
  }

  return {
    engine,
    library,
    state: () => state,
    settings: () => settings,

    configure(patch: Partial<Settings>): void {
      const { output } = settings
      settings = { ...settings, ...patch }
      saveSettings(settings)
      applyLanguage(settings.language)
      opening?.then(apply).catch(() => {})
      update({ region: settings.region, language: settings.language, playback: settings.playback })
      if (settings.output !== output) syncOutput()
    },

    subscribe(listener: (state: AppState) => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    download(media: MediaRef[], options: AddOptions = {}): void {
      if (settings.quality !== "ask") {
        engine().then(({ queue }) => enqueue(queue, media, options)).catch(() => {})
        return
      }
      void askQuality(media).then(quality => {
        if (quality === null) return
        engine().then(({ queue }) => enqueue(queue, media, { ...options, quality })).catch(() => {})
      })
    },

    cancel(itemId: string): void {
      engine().then(({ queue }) => queue.cancel(itemId)).catch(() => {})
    },

    async login(email: string, password: string, promptCode: CodePrompt): Promise<LoginOutcome> {
      prompt = promptCode
      try {
        const downloader = await engine()
        await downloader.login(email, password)
        update({ signedIn: true })
        return { status: "done" }
      } catch (error) {
        if (!isLoginError(error)) return { status: "failed", reason: "unavailable", detail: explainError(error) }
        if (error.reason === "cancelled") return { status: "cancelled" }
        return { status: "failed", reason: error.reason, detail: error.detail }
      } finally {
        prompt = null
      }
    },

    async logout(): Promise<void> {
      const downloader = await engine()
      await downloader.logout()
      update({ signedIn: false })
    },

    async close(): Promise<void> {
      AppEvents.scenePhase.removeListener(onScenePhase)
      if (outputTimer !== null) clearTimeout(outputTimer)
      const downloader = await opening?.catch(() => null)
      await downloader?.close()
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
