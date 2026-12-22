import type { KeyValueStore } from "../util"
import {
  SourceError, normalizeSourceURL, parseSource,
  type Source, type SourceApp, type SourceErrorCode,
} from "./parse"

export type GetText = (url: string) => Promise<{ status: number, body: string }>

export interface SourceCache {
  read(url: string): string | null
  write(url: string, body: string): void
  remove(url: string): void
}

export interface SourceLibraryDeps {
  store: KeyValueStore
  cache: SourceCache
  getText: GetText
  now?: () => number
}

export interface SourceEntry {
  url: string
  source: Source | null
  error: SourceErrorCode | null
  loading: boolean
}

export interface AppMatch {
  source: Source
  app: SourceApp
}

const LIST_KEY = "sources.v1"

const FETCHED_KEY = `${LIST_KEY}.fetchedAt`
const STALE_AFTER_MS = 60 * 60 * 1000

export class SourceLibrary {
  private readonly entries: SourceEntry[]
  private readonly fetchedAt: Map<string, number>
  private readonly now: () => number
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: SourceLibraryDeps) {
    this.now = deps.now ?? Date.now
    this.fetchedAt = new Map(Object.entries(deps.store.get<Record<string, number>>(FETCHED_KEY) ?? {}))
    const urls = deps.store.get<string[]>(LIST_KEY) ?? []
    this.entries = urls.filter(url => typeof url === "string").map(url => this.fromCache(url))
  }

  get list(): readonly SourceEntry[] {
    return this.entries
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async add(input: string): Promise<Source> {
    const url = normalizeSourceURL(input)
    if (this.entries.some(entry => entry.url === url)) throw new SourceError("duplicate", url)
    const body = await download(this.deps.getText, url)
    const source = parseSource(body, url)
    if (this.entries.some(entry => entry.source?.identifier === source.identifier)) {
      throw new SourceError("duplicate", source.identifier)
    }
    this.deps.cache.write(url, body)
    this.entries.push({ url, source, error: null, loading: false })
    this.fetchedAt.set(url, this.now())
    this.persist()
    this.notify()
    return source
  }

  remove(url: string): void {
    const index = this.entries.findIndex(entry => entry.url === url)
    if (index < 0) return
    this.entries.splice(index, 1)
    this.deps.cache.remove(url)
    this.fetchedAt.delete(url)
    this.persist()
    this.notify()
  }

  async refresh(url?: string): Promise<void> {
    await this.reload(this.entries.filter(entry => url === undefined || entry.url === url))
  }

  async refreshStale(): Promise<void> {
    await this.reload(this.entries.filter(entry => !entry.loading && this.isStale(entry)))
  }

  private isStale(entry: SourceEntry): boolean {
    const age = this.now() - (this.fetchedAt.get(entry.url) ?? 0)
    return entry.source === null || age < 0 || age >= STALE_AFTER_MS
  }

  private async reload(entries: SourceEntry[]): Promise<void> {
    if (entries.length === 0) return
    for (const entry of entries) entry.loading = true
    this.notify()
    await Promise.all(entries.map(async entry => {
      try {
        const body = await download(this.deps.getText, entry.url)
        entry.source = parseSource(body, entry.url)
        entry.error = null
        this.deps.cache.write(entry.url, body)
        this.fetchedAt.set(entry.url, this.now())
      } catch (error) {
        entry.error = error instanceof SourceError ? error.code : "network"
      } finally {
        entry.loading = false
      }
    }))
    this.persist()
    this.notify()
  }

  search(query: string, url?: string): AppMatch[] {
    const needle = query.trim().toLowerCase()
    const matches: AppMatch[] = []
    for (const entry of this.entries) {
      const source = entry.source
      if (source === null || (url !== undefined && entry.url !== url)) continue
      for (const app of source.apps) {
        if (needle.length === 0 || haystack(app).includes(needle)) matches.push({ source, app })
      }
    }
    return matches
  }

  private fromCache(url: string): SourceEntry {
    const body = this.deps.cache.read(url)
    if (body === null) return { url, source: null, error: null, loading: false }
    try {
      return { url, source: parseSource(body, url), error: null, loading: false }
    } catch (error) {
      return { url, source: null, error: error instanceof SourceError ? error.code : "notSource", loading: false }
    }
  }

  private persist(): void {
    const urls = this.entries.map(entry => entry.url)
    this.deps.store.set(LIST_KEY, urls)
    this.deps.store.set(FETCHED_KEY, Object.fromEntries(urls.map(url => [url, this.fetchedAt.get(url) ?? 0])))
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

export async function download(getText: GetText, url: string): Promise<string> {
  let response: { status: number, body: string }
  try {
    response = await getText(url)
  } catch (error) {
    throw new SourceError("network", String(error))
  }
  if (response.status < 200 || response.status >= 300) throw new SourceError("http", String(response.status))
  return response.body
}

function haystack(app: SourceApp): string {
  return [app.name, app.developer, app.subtitle ?? "", app.bundleIdentifier ?? ""].join("\n").toLowerCase()
}
