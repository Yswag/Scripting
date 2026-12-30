import { Script } from "scripting"

export type PatchStage = "detect" | "patch" | "pack"

export type PatchEngine = "netflix" | "mutube"

export interface PatchOptions {
  engine: PatchEngine
  ipaPath: string
  outputPath: string
  onStage?: (stage: PatchStage) => void
  onLog?: (line: string) => void
  onProgress?: (fraction: number) => void
}

export interface PatchResult {
  ipaPath: string
  appName: string
  bundleId: string | null
  handlerKey: string
  handlerSummary: string
  wired: string[]
  removed: string[]
  bytes: number
}

interface WorkerResult {
  ok: boolean
  failed?: string[]
  appName?: string
  bundleId?: string | null
  handler?: string
  summary?: string
  wired?: string[]
  removed?: string[]
  bytes?: number
}

const SHIMS = ["gen2_unity", "gen0_unity", "gen2_objc", "gen0_objc"]

const ENGINES: Record<PatchEngine, { script: string; assets: string[]; shims: boolean }> = {
  netflix: { script: "lib/patcher.py", assets: [], shims: true },
  mutube: { script: "lib/mutube/patcher.py", assets: ["lib/mutube/inject.js"], shims: false },
}

function jobsRoot(): string {
  return FileManager.appGroupDocumentsDirectory + "/FairDecrypt/patch-jobs"
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function newLines(path: string, seen: number): string[] {
  if (!FileManager.existsSync(path)) return []
  return FileManager.readAsStringSync(path)
    .split("\n")
    .filter(line => line.trim().length > 0)
    .slice(seen)
}

let queue: Promise<unknown> = Promise.resolve()

function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work)
  queue = next.catch(() => undefined)
  return next
}

export function patchIPA(options: PatchOptions): Promise<PatchResult> {
  return serial(async () => {
    if (typeof Python === "undefined") throw new Error("這個執行環境沒有 Python，無法補丁")

    const dir = jobsRoot()
    if (FileManager.existsSync(dir)) await FileManager.remove(dir)
    const engine = ENGINES[options.engine]
    await FileManager.createDirectory(dir, true)
    FileManager.copyFileSync(Script.directory + "/lib/worker.py", dir + "/worker.py")
    FileManager.copyFileSync(Script.directory + "/" + engine.script, dir + "/patcher.py")
    for (const asset of engine.assets) {
      FileManager.copyFileSync(Script.directory + "/" + asset, dir + "/" + asset.slice(asset.lastIndexOf("/") + 1))
    }
    if (engine.shims) {
      for (const shim of SHIMS) {
        FileManager.copyFileSync(Script.directory + "/lib/shims/" + shim + ".bin", dir + "/" + shim + ".bin")
      }
    }

    const logPath = dir + "/progress.log"
    const resultPath = dir + "/result.json"

    try {
      let finished = false
      let seen = 0
      const job = Python.runFile(dir + "/worker.py", {
        cwd: Device.isMac ? Script.directory : dir,
        queryParameters: {
          ipa: options.ipaPath,
          output: options.outputPath,
          shimdir: dir,
          log: logPath,
          result: resultPath,
        },
      }).then((value: { output?: string }) => {
        finished = true
        return value
      })

      const drain = (): void => {
        const lines = newLines(logPath, seen)
        seen += lines.length
        for (const line of lines) {
          if (line.startsWith("@stage ")) {
            const name = line.slice(7).trim()
            if (name === "detect" || name === "patch" || name === "pack") options.onStage?.(name)
          } else if (line.startsWith("@progress ")) {
            options.onProgress?.(Number(line.slice(10)) / 100)
          } else {
            options.onLog?.(line)
          }
        }
      }

      while (!finished) {
        await sleep(200)
        drain()
      }
      const execution = await job
      drain()

      if (!FileManager.existsSync(resultPath)) throw new Error(execution.output || "worker.py 沒有寫出結果")
      const outcome = JSON.parse(FileManager.readAsStringSync(resultPath)) as WorkerResult
      if (!outcome.ok) throw new Error(outcome.failed?.[0] ?? "補丁失敗")

      return {
        ipaPath: options.outputPath,
        appName: outcome.appName ?? "",
        bundleId: outcome.bundleId ?? null,
        handlerKey: outcome.handler ?? "",
        handlerSummary: outcome.summary ?? "",
        wired: outcome.wired ?? [],
        removed: outcome.removed ?? [],
        bytes: outcome.bytes ?? 0,
      }
    } finally {
      if (FileManager.existsSync(dir)) await FileManager.remove(dir)
    }
  })
}
