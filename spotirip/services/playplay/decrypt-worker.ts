import { Worker } from "node:worker_threads"
import { Path, Script } from "scripting"
import type { AbortSignal } from "scripting"
import { createCipherKernel } from "./kernel"
import { openCipherFromKey } from "./cipher"
import { playplayAssetDirectory } from "./resources"

const WORKER_SOURCE: string = `
const { parentPort } = require("node:worker_threads")
const createCipherKernel = ${createCipherKernel.toString()}

const hexToBytes = (hex) => {
  const out = new Uint8Array(hex.length / 2)
  for (let index = 0; index < out.length; index += 1) out[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  return out
}

const loadAll = (path, size) => {
  const file = FileEntity.openForReading(path)
  try {
    const data = file.read(size)
    const bytes = data.toUint8Array()
    if (bytes.length !== size) throw new Error("short read " + path)
    return bytes
  } finally {
    file.close()
  }
}

const parseTransform = (bytes) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 6
  const readU32 = () => {
    const value = view.getUint32(offset, true)
    offset += 4
    return value
  }
  const record = {
    add1: readU32(), xor1: readU32(), mul1: readU32(), mask1: readU32(),
    add2: readU32(), xor2: readU32(), mul2: readU32(), mask2: readU32(),
    stateOffset: bytes[offset + 1], tailOffset: 0, t1: 0, t2: new Uint8Array(0), t3: 0, t4: new Uint8Array(0)
  }
  offset += 2
  record.tailOffset = view.getUint16(offset, true)
  offset += 2
  record.t1 = readU32()
  record.t2 = bytes.slice(offset, offset + 1024)
  offset += 1024
  record.t3 = readU32()
  record.t4 = bytes.slice(offset, offset + 4096)
  return record
}

const CHUNK = 4 * 1024 * 1024

parentPort.on("message", (job) => {
  try {
    const tableBytes = loadAll(job.tablesPath, job.tablesSize)
    const tables = new Uint32Array(tableBytes.byteLength >>> 2)
    new Uint8Array(tables.buffer).set(tableBytes)
    const record = parseTransform(loadAll(job.transformPath, job.transformSize))
    const kernel = createCipherKernel(tables, record)
    const state = hexToBytes(job.state)
    const counter = hexToBytes(job.counter)
    let block = job.currentBlock
    let offset = job.offset
    let remaining = job.length
    const source = FileEntity.openForReading(job.input)
    const target = FileEntity.openNewForWriting(job.output)
    try {
      while (remaining > 0) {
        const want = Math.min(CHUNK, remaining)
        const data = source.read(want)
        const chunk = data.toUint8Array()
        if (chunk.length !== want) throw new Error("short input " + chunk.length + "/" + want)
        block = kernel.decrypt(state, counter, block, offset, chunk)
        target.write(Data.fromUint8Array(chunk))
        offset += want
        remaining -= want
        parentPort.postMessage({ id: job.id, done: job.length - remaining })
      }
    } finally {
      source.close()
      target.close()
    }
    parentPort.postMessage({ id: job.id, complete: true, block })
  } catch (error) {
    parentPort.postMessage({ id: job.id, error: String(error && error.message ? error.message : error) })
  }
})

parentPort.postMessage({ ready: true })
`

export interface DecryptFileOptions {
  key: Uint8Array
  input: string
  output: string
  offset?: number
  inputSize?: number
  signal?: AbortSignal
  onProgress?: (done: number) => void
}

export interface DecryptFileResult {
  block: number
}

function formatHex(bytes: Uint8Array): string {
  let text = ""
  for (let index = 0; index < bytes.length; index += 1) text += bytes[index].toString(16).padStart(2, "0")
  return text
}

interface WorkerMessage {
  ready?: boolean
  id?: number
  done?: number
  complete?: boolean
  block?: number
  error?: string
}

function removeFile(path: string): void {
  try {
    if (FileManager.existsSync(path)) FileManager.removeSync(path)
  } catch {}
}

function abortFailure(): Error {
  const error = new Error("aborted")
  error.name = "AbortError"
  return error
}

export function decryptFile(options: DecryptFileOptions): Promise<DecryptFileResult> {
  const offset: number = options.offset ?? 0
  if (offset % 16 !== 0) return Promise.reject(new Error("decrypt offset must be block aligned"))
  const inputSize: number = options.inputSize ?? FileManager.statSync(options.input).size
  const length: number = inputSize - offset
  if (length < 0) return Promise.reject(new Error("decrypt range is invalid"))
  let cipher
  try {
    cipher = openCipherFromKey(options.key)
    if (offset > 0) cipher.seekTo(offset)
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)))
  }
  if (FileManager.existsSync(options.output)) FileManager.removeSync(options.output)
  const assetDirectory: string = playplayAssetDirectory()
  const tablesPath: string = Path.join(assetDirectory, "cipher-tables.bin")
  const transformPath: string = Path.join(assetDirectory, "ciphervm-transform.bin")
  const job = {
    id: 1,
    input: options.input,
    inputSize,
    output: options.output,
    offset,
    length,
    currentBlock: cipher.currentBlock,
    state: formatHex(cipher.state),
    counter: formatHex(cipher.counter),
    tablesPath,
    tablesSize: FileManager.statSync(tablesPath).size,
    transformPath,
    transformSize: FileManager.statSync(transformPath).size,
  }
  return new Promise<DecryptFileResult>((resolve, reject) => {
    if (options.signal?.aborted === true) {
      removeFile(options.output)
      reject(abortFailure())
      return
    }
    const worker = new Worker(WORKER_SOURCE, { eval: true })
    let sent = false
    let settled = false
    let onAbort: (() => void) | null = null
    const finish = (): void => {
      if (onAbort !== null) {
        try { options.signal?.removeEventListener("abort", onAbort) } catch {}
        onAbort = null
      }
    }
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      finish()
      worker.terminate()
      removeFile(options.output)
      reject(error)
    }
    if (options.signal !== undefined) {
      onAbort = (): void => { fail(abortFailure()) }
      try { options.signal.addEventListener("abort", onAbort) } catch {}
    }
    worker.on("message", (message: WorkerMessage): void => {
      if (message.ready === true) {
        if (!sent) {
          sent = true
          worker.postMessage(job)
        }
        return
      }
      if (message.error !== undefined) {
        fail(new Error("decrypt worker: " + message.error))
        return
      }
      if (message.done !== undefined) {
        options.onProgress?.(message.done)
        return
      }
      if (message.complete === true) {
        if (settled) return
        const written: number = FileManager.existsSync(options.output) ? FileManager.statSync(options.output).size : 0
        if (written !== length) {
          fail(new Error("decrypt worker wrote " + written + " of " + length + " bytes"))
          return
        }
        settled = true
        finish()
        worker.terminate()
        resolve({ block: message.block ?? 0 })
      }
    })
    worker.on("error", (error: unknown): void => {
      fail(error instanceof Error ? error : new Error(String(error)))
    })
    worker.on("exit", (code: number): void => {
      fail(new Error("decrypt worker exited " + code))
    })
  })
}
