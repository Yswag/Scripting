import type { AbortSignal } from "scripting"
import type { AmpPage, AmpQuery, AmpReader } from "../apple/amp"

const LANES = 8

function offsetOf(next: string): number | null {
  const value = /[?&]offset=([0-9]+)(?:&|$)/.exec(next)?.[1]
  return value === undefined ? null : Number(value)
}

async function pagesAt(amp: AmpReader, path: string, query: AmpQuery, offsets: number[], signal?: AbortSignal): Promise<AmpPage[]> {
  const pages: AmpPage[] = []
  let position = 0
  const lane = async (): Promise<void> => {
    while (position < offsets.length) {
      const index = position
      position += 1
      try {
        pages[index] = await amp.page(path, { ...query, offset: offsets[index] }, signal)
      } catch (error) {
        position = offsets.length
        throw error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(LANES, offsets.length) }, lane))
  return pages
}

export async function remainingItems(amp: AmpReader, path: string, query: AmpQuery, first: AmpPage, signal?: AbortSignal): Promise<any[]> {
  const items: any[] = []
  const seen = new Set<string>()
  let next = first.next
  const step = next === null ? null : offsetOf(next)
  if (first.total !== null && step !== null && step > 0 && step < first.total) {
    const offsets: number[] = []
    for (let offset = step; offset < first.total; offset += step) offsets.push(offset)
    const pages = await pagesAt(amp, path, query, offsets, signal)
    for (const page of pages) items.push(...page.items)
    next = pages[pages.length - 1].next
  }
  while (next !== null) {
    if (seen.has(next)) throw new Error("catalog: repeated pagination cursor")
    seen.add(next)
    const page = await amp.page(next, query, signal)
    items.push(...page.items)
    next = page.next
  }
  return items
}
