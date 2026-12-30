import { Script } from "scripting"

export type DecryptStage = "unpack" | "decrypt" | "pack"

export interface DecryptOptions {
  ipaPath: string
  outputPath: string
  onStage?: (stage: DecryptStage) => void
  onLog?: (line: string) => void
  onProgress?: (fraction: number) => void
}

export class DecryptCancelled extends Error {
  constructor() {
    super("cancelled")
    this.name = "DecryptCancelled"
  }
}

export interface DecryptResult {
  ipaPath: string
  decrypted: number
  plain: number
  failed: string[]
  seconds: Record<string, number>
}

export type IpaPlatform = "tvos" | "visionos"

export interface RawMeta {
  name: string
  bundleId: string
  shortVersion: string
  build: string
  icon: boolean
  encrypted: boolean | null
  netflixSdk: boolean
  mutube: boolean
  platform: IpaPlatform | null
}

interface JobResult {
  ok: boolean
  cancelled?: boolean
  failed?: string[]
}

function jobsRoot(): string {
  return FileManager.appGroupDocumentsDirectory + "/FairDecrypt/jobs"
}

function cancelPath(): string {
  return jobsRoot() + "/cancel"
}

export function cancelDecrypt(): void {
  if (FileManager.existsSync(jobsRoot())) FileManager.writeAsStringSync(cancelPath(), "1")
}

function uniqueWorkName(): string {
  return `work-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function workPath(dir: string): string {
  // fairplayd runs as _fpsd and must traverse the extracted .app/SINF tree.
  // The script container under /Users/... is not readable by _fpsd.
  return Device.isMac ? `/private/tmp/FairDecrypt/${uniqueWorkName()}` : `${dir}/${uniqueWorkName()}`
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

let queue: Promise<unknown> = Promise.resolve()

function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work)
  queue = next.catch(() => undefined)
  return next
}

function newLines(path: string, seen: number): string[] {
  if (!FileManager.existsSync(path)) return []
  return FileManager.readAsStringSync(path)
    .split("\n")
    .filter(line => line.trim().length > 0)
    .slice(seen)
}

async function runJob<T extends JobResult>(
  params: Record<string, unknown>,
  onLine?: (line: string) => void
): Promise<T> {
  const dir = jobsRoot()
  if (FileManager.existsSync(dir)) await FileManager.remove(dir)
  await FileManager.createDirectory(dir, true)
  const scriptPath = dir + "/ipa.py"
  const logPath = dir + "/progress.log"
  const resultPath = dir + "/result.json"
  FileManager.copyFileSync(Script.directory + "/lib/ipa.py", scriptPath)

  try {
    let finished = false
    let seen = 0
    const job = Python.runFile(scriptPath, {
      cwd: Device.isMac ? Script.directory : dir,
      queryParameters: { ...params, work: workPath(dir), log: logPath, result: resultPath, cancel: cancelPath() },
    }).then(result => {
      finished = true
      return result
    })

    const drain = (): void => {
      const lines = newLines(logPath, seen)
      seen += lines.length
      if (onLine) lines.forEach(onLine)
    }
    while (!finished) {
      await sleep(250)
      drain()
    }
    const execution = await job
    drain()

    if (!FileManager.existsSync(resultPath)) throw new Error(execution.output || "ipa.py 沒有寫出結果")
    return JSON.parse(FileManager.readAsStringSync(resultPath)) as T
  } finally {
    if (FileManager.existsSync(dir)) await FileManager.remove(dir)
  }
}

export function decryptIPA(options: DecryptOptions): Promise<DecryptResult> {
  return serial(async () => {
    const outcome = await runJob<JobResult & Omit<DecryptResult, "ipaPath">>(
      { command: "decrypt", ipa: options.ipaPath, output: options.outputPath },
      line => {
        if (line.startsWith("@stage ")) options.onStage?.(line.slice(7) as DecryptStage)
        else if (line.startsWith("@progress ")) options.onProgress?.(Number(line.slice(10)) / 100)
        else options.onLog?.(line)
      }
    )
    if (outcome.cancelled) throw new DecryptCancelled()
    const failed = Array.isArray(outcome.failed) ? outcome.failed : []
    if (!outcome.ok) throw new Error(failed.length > 1 ? `${failed.length} 個檔案未解密：${failed[0]}` : failed[0] ?? "解密失敗")
    return {
      ipaPath: options.outputPath,
      decrypted: outcome.decrypted,
      plain: outcome.plain,
      failed,
      seconds: outcome.seconds ?? {},
    }
  })
}

export function readMeta(items: { ipa: string; icon: string }[]): Promise<(RawMeta | null)[]> {
  return serial(async () => {
    const outcome = await runJob<JobResult & { items?: (RawMeta | { error: string })[] }>({
      command: "meta",
      items,
    })
    return items.map((_, index) => {
      const item = outcome.items?.[index]
      return item && !("error" in item) ? item : null
    })
  })
}
