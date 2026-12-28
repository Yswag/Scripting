import { Worker } from "node:worker_threads"
import { gunzipSync } from "node:zlib"
import { Path, Script } from "scripting"
import { playplayAssetDirectory, playplayManifestSignature } from "./resources"

type Bytes = Uint8Array

const BUILTIN_ASSET_DIRECTORY: string = Path.join(Script.directory, "assets", "playplay")
const CACHE_DIRECTORY: string = Path.join(FileManager.appGroupDocumentsDirectory, "SpotiRip", "cache", "playplay")
const IDLE_TIMEOUT_MS: number = 60000

interface PreparedAsset {
  path: string
  size: number
}

interface DeriveMessage {
  ready?: boolean
  id?: number
  key?: string
  error?: string
}

interface PendingJob {
  resolve: (key: Bytes) => void
  reject: (error: Error) => void
}

interface WorkerSession {
  worker: Worker
  signature: string
  ready: Promise<void>
  rejectReady: (error: Error) => void
  pending: Map<number, PendingJob>
}

const WORKER_SOURCE: string = `
const { parentPort } = require("node:worker_threads")

const hexToBytes = (hex) => {
  const out = new Uint8Array(hex.length / 2)
  for (let index = 0; index < out.length; index += 1) out[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  return out
}

const bytesToHex = (bytes) => {
  let text = ""
  for (let index = 0; index < bytes.length; index += 1) text += bytes[index].toString(16).padStart(2, "0")
  return text
}

const readAll = (path, size) => {
  const file = FileEntity.openForReading(path)
  try {
    const bytes = new Uint8Array(size)
    let offset = 0
    while (offset < size) {
      const data = file.read(Math.min(1024 * 1024, size - offset))
      const chunk = data.toUint8Array()
      if (chunk.length === 0) break
      bytes.set(chunk, offset)
      offset += chunk.length
    }
    if (offset !== size) throw new Error("short read " + path + " " + offset + "/" + size)
    return bytes
  } finally {
    file.close()
  }
}

const readCString = (memory, ptr) => {
  const view = new Uint8Array(memory.buffer)
  let text = ""
  let index = ptr
  while (index < view.length && view[index] !== 0) {
    text += String.fromCharCode(view[index])
    index += 1
  }
  return text
}

let ex = null
let runtime = 0
let responsePtr = 0
let resultPtr = 0
let errorPtr = 0
const errorSize = 512

const view = () => new Uint8Array(ex.memory.buffer)

const alloc = (size) => {
  const ptr = ex.alloc(size) >>> 0
  if (ptr === 0) throw new Error("derive wasm: alloc failed " + size)
  return ptr
}

const open = async (job) => {
  const wasmBytes = readAll(job.wasmPath, job.wasmSize)
  const { instance } = await WebAssembly.instantiate(wasmBytes, {})
  ex = instance.exports
  if (typeof ex._initialize === "function") ex._initialize()
  const programPtr = alloc(job.programSize)
  view().set(readAll(job.programPath, job.programSize), programPtr)
  const memoryPtr = alloc(job.memorySize)
  view().set(readAll(job.memoryPath, job.memorySize), memoryPtr)
  responsePtr = alloc(24)
  resultPtr = alloc(28)
  errorPtr = alloc(errorSize)
  runtime = ex.clean_open(programPtr, job.programSize, memoryPtr, job.memorySize, errorPtr, errorSize) >>> 0
  if (runtime === 0) throw new Error("clean_open: " + readCString(ex.memory, errorPtr))
}

parentPort.on("message", async (job) => {
  try {
    if (runtime === 0) await open(job)
    view().set(hexToBytes(job.responseHex), responsePtr)
    const rc = ex.clean_derive(runtime, responsePtr, 24, resultPtr) | 0
    if (rc !== 0) throw new Error("clean_derive: " + readCString(ex.memory, ex.clean_error(runtime) >>> 0))
    parentPort.postMessage({ id: job.id, key: bytesToHex(view().slice(resultPtr, resultPtr + 28)) })
  } catch (error) {
    parentPort.postMessage({ id: job.id, error: String(error && error.message ? error.message : error) })
  }
})

parentPort.postMessage({ ready: true })
`

let session: WorkerSession | null = null
let queue: Promise<void> = Promise.resolve()
let nextId: number = 1
let idleTimer: ReturnType<typeof setTimeout> | null = null

function bytesToHex(bytes: Bytes): string {
  let text: string = ""
  for (let index = 0; index < bytes.length; index += 1) text += bytes[index].toString(16).padStart(2, "0")
  return text
}

function hexToBytes(hex: string): Bytes {
  const out: Bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < out.length; index += 1) out[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  return out
}

function disposeSession(target: WorkerSession, error: Error): void {
  if (session !== target) return
  session = null
  if (idleTimer !== null) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  target.rejectReady(error)
  for (const job of target.pending.values()) job.reject(error)
  target.pending.clear()
  target.worker.terminate()
}

function createSession(signature: string): WorkerSession {
  const worker = new Worker(WORKER_SOURCE, { eval: true })
  const pending: Map<number, PendingJob> = new Map<number, PendingJob>()
  let resolveReady: () => void = (): void => undefined
  let rejectReady: (error: Error) => void = (): void => undefined
  const ready: Promise<void> = new Promise<void>((resolve, reject): void => {
    resolveReady = resolve
    rejectReady = reject
  })
  const created: WorkerSession = { worker, signature, ready, rejectReady, pending }
  worker.on("message", (message: DeriveMessage): void => {
    if (message.ready === true) {
      resolveReady()
      return
    }
    if (message.id === undefined) return
    const job: PendingJob | undefined = pending.get(message.id)
    if (job === undefined) return
    pending.delete(message.id)
    if (message.error !== undefined) {
      const error: Error = new Error("derive worker: " + message.error)
      disposeSession(created, error)
      job.reject(error)
      return
    }
    if (message.key === undefined) {
      const error: Error = new Error("derive worker: empty result")
      disposeSession(created, error)
      job.reject(error)
      return
    }
    job.resolve(hexToBytes(message.key))
  })
  worker.on("error", (error: unknown): void => {
    disposeSession(created, error instanceof Error ? error : new Error(String(error)))
  })
  worker.on("exit", (code: number): void => {
    disposeSession(created, new Error("derive worker exited " + code))
  })
  return created
}

function scheduleIdleDispose(): void {
  if (idleTimer !== null) clearTimeout(idleTimer)
  idleTimer = setTimeout((): void => {
    idleTimer = null
    if (session !== null) disposeSession(session, new Error("derive worker idle"))
  }, IDLE_TIMEOUT_MS)
}

function pruneOldAssets(baseName: string, keepPath: string): void {
  try {
    if (!FileManager.existsSync(CACHE_DIRECTORY)) return
    const keepName: string = keepPath.slice(keepPath.lastIndexOf("/") + 1)
    for (const name of FileManager.readDirectorySync(CACHE_DIRECTORY)) {
      if (name === keepName) continue
      if (!name.startsWith(baseName + ".") || !name.endsWith(".bin")) continue
      try { FileManager.removeSync(Path.join(CACHE_DIRECTORY, name)) } catch {}
    }
  } catch {}
}

function prepareAsset(baseName: string): PreparedAsset {
  const sourcePath: string = Path.join(playplayAssetDirectory(), baseName + ".gz")
  if (!FileManager.existsSync(sourcePath)) throw new Error("playplay: missing asset " + baseName + ".gz")
  const sourceSize: number = FileManager.statSync(sourcePath).size
  const version: string = playplayManifestSignature() ?? String(sourceSize)
  const cachedPath: string = Path.join(CACHE_DIRECTORY, baseName + "." + version + ".bin")
  if (FileManager.existsSync(cachedPath)) {
    pruneOldAssets(baseName, cachedPath)
    return { path: cachedPath, size: FileManager.statSync(cachedPath).size }
  }
  const compressed: Parameters<typeof gunzipSync>[0] = Buffer.from(FileManager.readAsBytesSync(sourcePath)) as unknown as Parameters<typeof gunzipSync>[0]
  const unzipped = gunzipSync(compressed)
  const decompressed: Bytes = new Uint8Array(unzipped)
  FileManager.createDirectorySync(CACHE_DIRECTORY, true)
  FileManager.writeAsBytesSync(cachedPath, decompressed)
  pruneOldAssets(baseName, cachedPath)
  return { path: cachedPath, size: decompressed.length }
}

async function runDerive(response: Bytes): Promise<Bytes> {
  if (response.length !== 24) throw new Error("derive response must be 24 bytes")
  const program: PreparedAsset = prepareAsset("program.bin")
  const memory: PreparedAsset = prepareAsset("initial-memory.bin")
  const wasmCandidate: string = Path.join(playplayAssetDirectory(), "derive.wasm")
  const wasmPath: string = FileManager.existsSync(wasmCandidate) ? wasmCandidate : Path.join(BUILTIN_ASSET_DIRECTORY, "derive.wasm")
  if (!FileManager.existsSync(wasmPath)) throw new Error("playplay: missing asset derive.wasm")
  const wasmSize: number = FileManager.statSync(wasmPath).size
  const signature: string = wasmPath + "|" + wasmSize + "|" + program.path + "|" + memory.path
  if (session === null || session.signature !== signature) {
    if (session !== null) disposeSession(session, new Error("derive worker replaced"))
    session = createSession(signature)
  }
  const current: WorkerSession = session
  if (idleTimer !== null) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  await current.ready
  const id: number = nextId
  nextId += 1
  const key: Bytes = await new Promise<Bytes>((resolve, reject): void => {
    current.pending.set(id, { resolve, reject })
    current.worker.postMessage({
      id,
      wasmPath,
      wasmSize,
      programPath: program.path,
      programSize: program.size,
      memoryPath: memory.path,
      memorySize: memory.size,
      responseHex: bytesToHex(response),
    })
  })
  scheduleIdleDispose()
  return key
}

export function deriveKey(response: Bytes): Promise<Bytes> {
  const run: Promise<Bytes> = queue.then(() => runDerive(response), () => runDerive(response))
  queue = run.then((): void => undefined, (): void => undefined)
  return run
}

export function disposeDeriveWorker(): void {
  if (session !== null) disposeSession(session, new Error("derive worker disposed"))
}
