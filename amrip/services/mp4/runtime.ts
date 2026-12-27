import { reopeningProcessor, type ReopeningProcessor } from "./part-processor"
import { openPartWorkers } from "./part-worker"

export interface Mp4RuntimeOptions {
  workDir?: string
}

export type Mp4Runtime = ReopeningProcessor

export function openMp4Runtime(options: Mp4RuntimeOptions = {}): Mp4Runtime {
  const workDir = options.workDir ?? `${FileManager.temporaryDirectory}/amrip-mp4`
  FileManager.createDirectorySync(workDir, true)
  return reopeningProcessor(() => openPartWorkers(workDir))
}
