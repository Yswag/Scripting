import { createNativePip } from "./nativePip"
import type { PipDriver, PipEvents } from "./types"

export type { PipDriver, PipEvents } from "./types"

type PipBackend = "native" | "system"

export interface PipSession {
  sync: () => Promise<void>
  driver: () => PipDriver | null
  release: () => void
}

function pipBackendOf(ctrl: VideoPlaybackController): PipBackend | null {
  const backend: string | undefined = ctrl.mediaInfo?.backend
  return backend === "native" || backend === "system" ? backend : null
}

export function createPipSession(
  ctrl: VideoPlaybackController,
  events: PipEvents,
  isReplacingStream: () => boolean,
): PipSession {
  let driver: PipDriver | null = null
  let backend: PipBackend | null = null
  let sessionSeq: number = 0

  const release = (): void => {
    sessionSeq++
    backend = null
    const current: PipDriver | null = driver
    driver = null
    current?.dispose()
    events.onAvailable(false)
  }

  const create = async (next: PipBackend): Promise<PipDriver> => {
    if (next === "native") return createNativePip(ctrl, events)
    const layerMod = await import("./layerPip")
    return layerMod.createLayerPip(events, isReplacingStream)
  }

  const sync = async (): Promise<void> => {
    const next: PipBackend | null = pipBackendOf(ctrl)
    if (next === null) {
      release()
      return
    }
    if (next !== backend) {
      release()
      backend = next
      const seq: number = sessionSeq
      const created: PipDriver = await create(next)
      if (seq !== sessionSeq) {
        created.dispose()
        return
      }
      driver = created
    }
    await driver?.refresh()
  }

  return { sync, driver: (): PipDriver | null => driver, release }
}
