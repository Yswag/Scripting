import type { Source, SourceApp, SourceVersion } from "./parse"

export interface AppMatch {
  source: Source
  app: SourceApp
}

export interface AppRanking {
  apps: AppMatch[]
  featured: AppMatch | null
}

const CLOCK_TOLERANCE_MS = 24 * 60 * 60 * 1000

export function searchApps(sources: readonly Source[], query: string): AppMatch[] {
  const needle = query.trim().toLowerCase()
  return sources.flatMap(source => source.apps
    .filter(app => needle.length === 0 || haystack(app).includes(needle))
    .map(app => ({ source, app })))
}

export function rankApps(sources: readonly Source[], now: number): AppRanking {
  const entries = searchApps(sources, "")
    .map(match => ({ match, time: updatedAt(match.app, now + CLOCK_TOLERANCE_MS) }))
    .sort((a, b) => a.time === b.time ? 0 : b.time - a.time)
  const [newest] = entries
  return {
    apps: entries.map(entry => entry.match),
    featured: newest === undefined || newest.time === -Infinity ? null : newest.match,
  }
}

export function newestFirst(sources: readonly Source[], now: number): AppMatch[] {
  return rankApps(sources, now).apps
}

export function recentlyUpdated(sources: readonly Source[], now: number): AppMatch | null {
  return rankApps(sources, now).featured
}

export function releaseOf(app: SourceApp): SourceVersion {
  return app.versions.find(version => version.build?.channel !== "nightly") ?? app.versions[0]
}

function updatedAt(app: SourceApp, latest: number): number {
  const times = app.versions
    .filter(version => version.build?.channel !== "nightly")
    .map(version => Date.parse(version.date ?? ""))
    .filter(time => !Number.isNaN(time) && time <= latest)
  return times.reduce((newest, time) => Math.max(newest, time), -Infinity)
}

function haystack(app: SourceApp): string {
  return [app.name, app.developer, app.subtitle ?? "", app.bundleIdentifier ?? ""].join("\n").toLowerCase()
}
