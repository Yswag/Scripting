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

export class SourceLibrary {
  private readonly entries: SourceEntry[]
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: SourceLibraryDeps) {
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
    const body = await this.download(url)
    const source = parseSource(body, url)
    if (this.entries.some(entry => entry.source?.identifier === source.identifier)) {
      throw new SourceError("duplicate", source.identifier)
    }
    this.deps.cache.write(url, body)
    this.entries.push({ url, source, error: null, loading: false })
    this.persist()
    this.notify()
    return source
  }

  remove(url: string): void {
    const index = this.entries.findIndex(entry => entry.url === url)
    if (index < 0) return
    this.entries.splice(index, 1)
    this.deps.cache.remove(url)
    this.persist()
    this.notify()
  }

  async refresh(): Promise<void> {
    if (this.entries.length === 0) return
    for (const entry of this.entries) entry.loading = true
    this.notify()
    await Promise.all(this.entries.map(async entry => {
      try {
        const body = await this.download(entry.url)
        entry.source = parseSource(body, entry.url)
        entry.error = null
        this.deps.cache.write(entry.url, body)
      } catch (error) {
        entry.error = error instanceof SourceError ? error.code : "network"
      } finally {
        entry.loading = false
      }
    }))
    this.notify()
  }

  search(query: string): AppMatch[] {
    const needle = query.trim().toLowerCase()
    const matches: AppMatch[] = []
    for (const entry of this.entries) {
      const source = entry.source
      if (source === null) continue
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

  private async download(url: string): Promise<string> {
    let response: { status: number, body: string }
    try {
      response = await this.deps.getText(url)
    } catch (error) {
      throw new SourceError("network", String(error))
    }
    if (response.status < 200 || response.status >= 300) throw new SourceError("http", String(response.status))
    return response.body
  }

  private persist(): void {
    this.deps.store.set(LIST_KEY, this.entries.map(entry => entry.url))
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

function haystack(app: SourceApp): string {
  return [app.name, app.developer, app.subtitle ?? "", app.bundleIdentifier].join("\n").toLowerCase()
}
