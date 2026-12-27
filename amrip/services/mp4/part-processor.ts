import { once } from "../async"
import type { Bytes } from "../encoding"
import type { AlacConfig } from "./alac"

export interface CbcsRegion {
  segments: Array<[number, number]>
  iv: Bytes
  cryptBlocks: number
  skipBlocks: number
}

export interface CbcsPlan {
  key: Bytes
  regions: CbcsRegion[]
}

export interface AlacSample {
  start: number
  end: number
  config: AlacConfig
}

export interface PartJob {
  plans: CbcsPlan[]
  alac: AlacSample[]
  runs: Array<[number, number]>
}

export interface PartProcessor {
  process(part: Bytes, job: PartJob): Promise<Data>
  close(): void
}

export interface ReopeningProcessor {
  warmUp(): void
  process(part: Bytes, job: PartJob): Promise<Data>
  close(): Promise<void>
}

export function reopeningProcessor(open: () => Promise<PartProcessor>): ReopeningProcessor {
  let latest: Promise<PartProcessor> | null = null
  let closed = false
  const current = once(() => {
    latest = open()
    return latest
  })
  return {
    warmUp(): void {
      if (!closed) current.get().catch(() => {})
    },
    async process(part: Bytes, job: PartJob): Promise<Data> {
      if (closed) throw new Error("mp4: part processor is closed")
      const processor = await current.get()
      try {
        return await processor.process(part, job)
      } catch (error) {
        if (closed) throw error
        if (current.invalidate(processor)) processor.close()
        return (await current.get()).process(part, job)
      }
    },
    async close(): Promise<void> {
      closed = true
      await latest?.then(processor => processor.close(), () => {})
    },
  }
}
