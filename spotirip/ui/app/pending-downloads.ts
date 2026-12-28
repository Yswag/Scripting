import type { QueueEntryInput } from "../../services/queue"
import type { AppController } from "./controller"
import type { OpenRoute } from "./stack"

export type DownloadInputs = Array<string | QueueEntryInput>

export interface DownloadGate {
  request(inputs: DownloadInputs): boolean
  resume(): void
  discard(): void
}

export function createDownloadGate(isSignedIn: () => boolean, enqueue: (inputs: DownloadInputs) => void): DownloadGate {
  let held: DownloadInputs = []
  return {
    request: (inputs: DownloadInputs): boolean => {
      if (isSignedIn()) {
        enqueue(inputs)
        return true
      }
      held = inputs.slice()
      return false
    },
    resume: (): void => {
      const inputs: DownloadInputs = held
      held = []
      if (inputs.length > 0) enqueue(inputs)
    },
    discard: (): void => { held = [] },
  }
}

export function startDownload(app: AppController, open: OpenRoute, inputs: DownloadInputs): boolean {
  const queued: boolean = app.enqueue(inputs)
  if (!queued) open({ kind: "login" })
  return queued
}
