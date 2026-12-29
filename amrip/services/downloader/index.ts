import { openAppleSession } from "../account"
import { LocalizedAmp } from "../apple/localized-amp"
import { StoreLoginError, type StoreLoginFailure } from "../apple/store"
import { Catalog } from "../catalog"
import type { DownloadContext } from "../download"
import { openMp4Runtime } from "../mp4"
import { DEFAULT_OUTPUT_ROOT, PathFormatter, type PathTemplates } from "../paths"
import { createPlayback, type Playback } from "../playback"
import { createDownloadQueue, type DownloadQueue, type QueueSettings, type SavedListener } from "../queue"

export { StoreLoginError, type StoreLoginFailure }

export interface DownloaderOptions extends QueueSettings {
  root?: () => string
  region?: string | null
  language?: string
  templates?: Partial<PathTemplates>
  onSaved?: SavedListener
  promptCode?: () => Promise<string | null>
  log?: (line: string) => void
}

export interface Downloader {
  readonly catalog: Catalog
  readonly queue: DownloadQueue
  readonly playback: Playback
  setLanguage(language: string): void
  login(email: string, password: string): Promise<void>
  logout(): Promise<void>
  close(): Promise<void>
}

export async function openDownloader(options: DownloaderOptions = {}): Promise<Downloader> {
  const { root = () => DEFAULT_OUTPUT_ROOT, region = null, language = "en", templates, onSaved, promptCode, log, ...settings } = options
  const session = await openAppleSession({ promptCode, log })
  const localized = new LocalizedAmp(session.amp, language)
  const runtime = openMp4Runtime()
  const context = (): DownloadContext => ({ store: session.store, amp: session.amp, runtime, paths: new PathFormatter(root(), { templates }) })
  const queue = createDownloadQueue({ context, onSaved, ...settings })
  const playback = createPlayback(session.amp)
  const drain = async (): Promise<void> => {
    queue.cancelAll()
    await queue.idle()
  }
  return {
    catalog: new Catalog(localized, region),
    queue,
    playback,
    setLanguage: (next: string) => localized.setLanguage(next),
    async login(email: string, password: string): Promise<void> {
      await drain()
      await session.login(email, password)
    },
    async logout(): Promise<void> {
      await drain()
      session.logout()
      queue.clearFinished()
    },
    async close(): Promise<void> {
      playback.close()
      await queue.close()
      await runtime.close()
    },
  }
}
