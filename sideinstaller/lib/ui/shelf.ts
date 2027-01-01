import { SIGNET_SOURCE_URL } from "../signet"
import { rankApps, type AppMatch, type Source } from "../sources"
import { engine } from "./engine"
import { availableSources, signetSource, sourceLibrary } from "./source-manager"

export interface Shelf {
  total: number
  featured: AppMatch | null
  shown: AppMatch[]
}

export function targetSources(): Source[] {
  const sources = availableSources()
  return engine.tvTargetUdid === null ? sources : sources.filter(source => source.url !== SIGNET_SOURCE_URL)
}

export async function refreshSources(): Promise<void> {
  if (engine.inRun) return
  await Promise.all([signetSource().refresh(), sourceLibrary().refresh()])
}

export async function refreshStaleSources(): Promise<void> {
  if (engine.inRun) return
  await Promise.all([signetSource().refreshStale(), sourceLibrary().refreshStale()])
}

const RESORT_AFTER_MS = 60 * 60 * 1000

let last: { sources: Source[], limit: number, at: number, shelf: Shelf } | null = null

export function shelfOf(sources: Source[], limit: number, now: number): Shelf {
  if (last !== null && last.limit === limit && now - last.at < RESORT_AFTER_MS
    && last.sources.length === sources.length && last.sources.every((source, index) => source === sources[index])) {
    return last.shelf
  }
  const ranking = rankApps(sources, now)
  const builtIn = sources
    .filter(source => source.url === SIGNET_SOURCE_URL)
    .flatMap(source => source.apps.map(app => ({ source, app })))
  const others = ranking.apps.filter(match => match.source.url !== SIGNET_SOURCE_URL)
  const shelf: Shelf = {
    total: ranking.apps.length,
    featured: ranking.featured,
    shown: [...builtIn, ...others].slice(0, limit),
  }
  last = { sources, limit, at: now, shelf }
  return shelf
}
