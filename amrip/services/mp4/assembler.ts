import type { AbortSignal } from "scripting"
import { throwIfAborted, yieldToMain } from "../async"
import type { Bytes } from "../encoding"
import { COPY_CHUNK, closeQuietly, ensureParent, removeIfPresent, toData } from "../files"
import { Mp4Decryptor } from "./decrypt"
import type { AlacSample, CbcsPlan } from "./part-processor"
import { FragmentIndex, alacRepairable, type PartSample } from "./remux"
import type { Mp4Runtime } from "./runtime"
import { applyTags, type Mp4Tags } from "./tags"

const MAX_IN_FLIGHT = 4

export interface M4aAssemblerOptions {
  runtime: Mp4Runtime
  key?: Bytes | Promise<Bytes> | null
  repairAlac?: boolean
  signal?: AbortSignal
}

export interface AssembledM4a {
  path: string
  size: number
}

export interface M4aAssembler {
  append(part: Bytes): Promise<void>
  finish(tags: Mp4Tags, onProgress?: (copied: number, total: number) => void): Promise<AssembledM4a>
  abort(): Promise<void>
}

function contiguousRuns(ranges: PartSample[]): Array<[number, number]> {
  const runs: Array<[number, number]> = []
  for (const range of ranges) {
    const last = runs[runs.length - 1]
    if (last !== undefined && last[1] === range.start) last[1] = range.end
    else runs.push([range.start, range.end])
  }
  return runs
}

function alacSamples(ranges: PartSample[]): AlacSample[] {
  const samples: AlacSample[] = []
  for (const range of ranges) {
    if (range.alac !== null && alacRepairable(range)) samples.push({ start: range.start, end: range.end, config: range.alac })
  }
  return samples
}

export async function openM4aAssembler(outputPath: string, options: M4aAssemblerOptions): Promise<M4aAssembler> {
  const payloadPath = `${outputPath}.amrip-payload`
  const assembledPath = `${outputPath}.amrip-tmp`
  const { runtime, signal } = options
  const encrypted = options.key !== undefined && options.key !== null
  if (encrypted) runtime.warmUp()
  const key: Bytes | null = encrypted ? await options.key ?? null : null
  throwIfAborted(signal)
  const decryptor = Mp4Decryptor.create({ key, kid: null, enhancedHlsSong: true })
  const repair = options.repairAlac !== false
  ensureParent(payloadPath)
  removeIfPresent(payloadPath)
  removeIfPresent(assembledPath)
  const index = new FragmentIndex()
  let payload: FileEntity | null = FileEntity.openNewForWriting(payloadPath)
  let written = 0
  let closed = false
  let tail: Promise<void> = Promise.resolve()
  const inFlight: Array<Promise<void>> = []

  const release = (): void => {
    if (closed) return
    closed = true
    closeQuietly(payload)
    payload = null
  }

  const samplesOf = async (part: Bytes, planned: CbcsPlan[], ranges: PartSample[]): Promise<Data[]> => {
    const plans = planned.filter(plan => plan.regions.length > 0)
    const alac = repair ? alacSamples(ranges) : []
    const runs = contiguousRuns(ranges)
    if (plans.length === 0 && alac.length === 0) return runs.map(([start, end]) => toData(part.subarray(start, end)))
    return [await runtime.process(part, { plans, alac, runs })]
  }

  const writeSamples = (chunks: Data[]): void => {
    if (payload === null) throw new Error("mp4: assembler is closed")
    for (const chunk of chunks) {
      payload.write(chunk)
      written += chunk.size
    }
  }

  const drain = async (): Promise<void> => {
    await tail
    inFlight.length = 0
  }

  return {
    async append(part: Bytes): Promise<void> {
      if (payload === null) throw new Error("mp4: assembler is closed")
      throwIfAborted(signal)
      while (inFlight.length >= MAX_IN_FLIGHT) await inFlight.shift()
      await yieldToMain()
      throwIfAborted(signal)
      if (payload === null) throw new Error("mp4: assembler is closed")
      const plans = decryptor === null ? [] : decryptor.planPart(part)
      const processed = samplesOf(part, plans, index.addPart(part))
      processed.catch(() => {})
      const previous = tail
      tail = previous.then(() => processed).then(writeSamples)
      tail.catch(() => {})
      inFlight.push(tail)
    },

    async finish(tags: Mp4Tags, onProgress?: (copied: number, total: number) => void): Promise<AssembledM4a> {
      if (payload === null) throw new Error("mp4: assembler is closed")
      let output: FileEntity | null = null
      let source: FileEntity | null = null
      try {
        await drain()
        const layout = index.build(moov => applyTags(moov, tags))
        if (layout.payloadSize !== written) throw new Error(`mp4: payload size ${written} does not match sample tables ${layout.payloadSize}`)
        closeQuietly(payload)
        payload = null
        output = FileEntity.openNewForWriting(assembledPath)
        output.write(toData(layout.header))
        source = FileEntity.openForReading(payloadPath)
        let copied = 0
        while (copied < written) {
          throwIfAborted(signal)
          const chunk = source.read(Math.min(COPY_CHUNK, written - copied))
          if (chunk.size === 0) throw new Error("mp4: payload ended early")
          output.write(chunk)
          copied += chunk.size
          onProgress?.(copied, written)
        }
        closeQuietly(source)
        source = null
        closeQuietly(output)
        output = null
        removeIfPresent(outputPath)
        FileManager.renameSync(assembledPath, outputPath)
        removeIfPresent(payloadPath)
        release()
        return { path: outputPath, size: layout.header.length + written }
      } catch (error) {
        closeQuietly(source)
        closeQuietly(output)
        release()
        removeIfPresent(payloadPath)
        removeIfPresent(assembledPath)
        throw error
      }
    },

    async abort(): Promise<void> {
      try { await tail } catch {}
      release()
      removeIfPresent(payloadPath)
      removeIfPresent(assembledPath)
    },
  }
}
