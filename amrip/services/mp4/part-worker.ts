import { Worker } from "node:worker_threads"
import { randomBytes, toHex, type Bytes } from "../encoding"
import { removeIfPresent } from "../files"
import { alacScannerSource, type AlacConfig } from "./alac"
import type { PartJob, PartProcessor } from "./part-processor"

const WORKERS = 4
const REPLY_TIMEOUT_MS = 20_000
const PREFIX = "part-"

const WORKER_SOURCE = `
const { parentPort } = require("node:worker_threads")
const scanner = ${alacScannerSource}

const bytesOf = hex => Uint8Array.from({ length: hex.length / 2 }, (_, index) => parseInt(hex.slice(index * 2, index * 2 + 2), 16))

const load = (path, size) => {
  const file = FileEntity.openForReading(path)
  try {
    const part = file.read(size).toUint8Array()
    if (part.length !== size) throw new Error("part length " + part.length + "/" + size)
    return part
  } finally {
    file.close()
  }
}

const save = (path, bytes) => {
  const file = FileEntity.openNewForWriting(path)
  try {
    file.write(Data.fromUint8Array(bytes))
  } finally {
    file.close()
  }
}

const gather = (part, [segments, iv, crypt, skip]) => {
  let length = 0
  for (const [, size] of segments) length += size
  const total = Math.floor(length / 16)
  if (total === 0) return null
  const period = crypt + skip
  if (period === 0 && segments.length === 1) {
    const start = segments[0][0]
    const cipher = part.subarray(start, start + total * 16)
    return { iv, cipher, scatter: plain => part.set(plain, start) }
  }
  const stream = new Uint8Array(length)
  let offset = 0
  for (const [position, size] of segments) {
    stream.set(part.subarray(position, position + size), offset)
    offset += size
  }
  const blocks = []
  for (let index = 0; index < total; index += 1) if (period === 0 || index % period < crypt) blocks.push(index)
  if (blocks.length === 0) return null
  const cipher = new Uint8Array(blocks.length * 16)
  blocks.forEach((block, order) => cipher.set(stream.subarray(block * 16, block * 16 + 16), order * 16))
  const scatter = plain => {
    blocks.forEach((block, order) => stream.set(plain.subarray(order * 16, order * 16 + 16), block * 16))
    let from = 0
    for (const [position, size] of segments) {
      part.set(stream.subarray(from, from + size), position)
      from += size
    }
  }
  return { iv, cipher, scatter }
}

const decrypt = (part, plan) => {
  const groups = plan.regions.map(region => gather(part, region)).filter(group => group !== null)
  if (groups.length === 0) return
  let length = 0
  for (const group of groups) length += 16 + group.cipher.length
  const chained = new Uint8Array(length)
  let at = 0
  for (const group of groups) {
    chained.set(bytesOf(group.iv), at)
    chained.set(group.cipher, at + 16)
    at += 16 + group.cipher.length
  }
  const output = Crypto.decryptAESCBC(Data.fromUint8Array(chained), Data.fromUint8Array(bytesOf(plan.key)), Data.fromUint8Array(new Uint8Array(16)))
  if (output === null) throw new Error("decryption refused")
  const plain = output.toUint8Array()
  if (plain.length !== length) throw new Error("plain length " + plain.length + "/" + length)
  at = 0
  for (const group of groups) {
    group.scatter(plain.subarray(at + 16, at + 16 + group.cipher.length))
    at += 16 + group.cipher.length
  }
}

const select = (part, runs) => {
  if (runs.length === 1) return part.slice(runs[0][0], runs[0][1])
  let length = 0
  for (const [start, end] of runs) length += end - start
  const output = new Uint8Array(length)
  let at = 0
  for (const [start, end] of runs) {
    output.set(part.subarray(start, end), at)
    at += end - start
  }
  return output
}

parentPort.on("message", ({ id, input, output, size, plans, configs, alac, runs }) => {
  try {
    const part = load(input, size)
    for (const plan of plans) decrypt(part, plan)
    for (const [start, end, config] of alac) scanner.repair(part.subarray(start, end), configs[config])
    save(output, select(part, runs))
    parentPort.postMessage({ id })
  } catch (error) {
    parentPort.postMessage({ id, error: String(error && error.message ? error.message : error) })
  }
})

if (typeof FileEntity === "undefined" || typeof Data === "undefined" || typeof Crypto === "undefined" || typeof Crypto.decryptAESCBC !== "function") throw new Error("native APIs missing")
parentPort.postMessage({ ready: true })
`

interface WorkerJob {
  size: number
  plans: Array<{ key: string; regions: Array<[Array<[number, number]>, string, number, number]> }>
  configs: AlacConfig[]
  alac: Array<[number, number, number]>
  runs: Array<[number, number]>
}

type WorkerReply = { ready: true } | { id: number; error?: string }

interface Waiting {
  resolve: () => void
  reject: (error: Error) => void
}

function workerJobOf(size: number, job: PartJob): WorkerJob {
  const configs: AlacConfig[] = []
  const alac = job.alac.map((sample): [number, number, number] => {
    let config = configs.indexOf(sample.config)
    if (config === -1) config = configs.push(sample.config) - 1
    return [sample.start, sample.end, config]
  })
  const plans = job.plans.map(plan => ({
    key: toHex(plan.key),
    regions: plan.regions.map((region): [Array<[number, number]>, string, number, number] => [region.segments, toHex(region.iv), region.cryptBlocks, region.skipBlocks]),
  }))
  return { size, plans, configs, alac, runs: job.runs }
}

function removeStale(workDir: string): void {
  for (const name of FileManager.readDirectorySync(workDir)) {
    if (name.startsWith(PREFIX)) removeIfPresent(`${workDir}/${name}`)
  }
}

function startTimer(action: () => void, delay: number): number | null {
  try {
    return setTimeout(action, delay)
  } catch {
    return null
  }
}

function within<T>(task: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = startTimer(() => reject(new Error("no answer")), REPLY_TIMEOUT_MS)
    task.then(resolve, reject).finally(() => { if (timer !== null) clearTimeout(timer) })
  })
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function openPartWorkers(workDir: string): Promise<PartProcessor> {
  const directory = `${workDir}/${PREFIX}${toHex(randomBytes(8))}`
  const workers: Worker[] = []
  const waiting = new Map<number, Waiting>()
  let sequence = 0
  let abandon: (error: Error) => void = () => {}
  const abandoned = new Promise<never>((_, reject) => { abandon = reject })
  abandoned.catch(() => {})

  const start = (): Promise<void> => new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_SOURCE, { eval: true })
    workers.push(worker)
    const fail = (error: Error): void => {
      reject(error)
      abandon(error)
    }
    worker.on("message", (reply: WorkerReply) => {
      if ("ready" in reply) return resolve()
      const entry = waiting.get(reply.id)
      if (entry === undefined) return
      if (reply.error === undefined) entry.resolve()
      else entry.reject(new Error(reply.error))
    })
    worker.on("error", (error: unknown) => fail(new Error(reasonOf(error))))
    worker.on("exit", () => fail(new Error("worker exited")))
  })

  const close = (): void => {
    abandon(new Error("closed"))
    for (const worker of workers) {
      try { Promise.resolve(worker.terminate()).catch(() => {}) } catch {}
    }
    removeIfPresent(directory)
  }

  try {
    removeStale(workDir)
    FileManager.createDirectorySync(directory, true)
    await within(Promise.all(Array.from({ length: WORKERS }, start)))
  } catch (error) {
    close()
    throw new Error(`mp4: part workers unavailable (${reasonOf(error)})`)
  }

  return {
    close,
    async process(part: Bytes, job: PartJob): Promise<Data> {
      const id = sequence++
      const input = `${directory}/${id}.in`
      const output = `${directory}/${id}.out`
      try {
        FileManager.writeAsBytesSync(input, part)
        const reply = new Promise<void>((resolve, reject) => { waiting.set(id, { resolve, reject }) })
        workers[id % workers.length].postMessage({ ...workerJobOf(part.length, job), id, input, output })
        await within(Promise.race([reply, abandoned]))
        const data = Data.fromFile(output)
        const expected = job.runs.reduce((sum, [from, to]) => sum + to - from, 0)
        if (data === null || data.size !== expected) throw new Error(`output ${data?.size ?? 0}/${expected}`)
        return data
      } catch (error) {
        throw new Error(`mp4: part processing failed (${reasonOf(error)})`)
      } finally {
        waiting.delete(id)
        removeIfPresent(input)
        removeIfPresent(output)
      }
    },
  }
}
