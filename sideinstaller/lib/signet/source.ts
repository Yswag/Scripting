import {
  INSTALL_SOURCES, fetchReleases, releasesAPI, repo,
  type GHRelease, type GetJson, type InstallSource,
} from "../builds"
import type { Source, SourceCache, SourceEntry, SourceErrorCode } from "../sources"
import type { KeyValueStore } from "../util"
import { signetApp } from "./apps"

export const SIGNET_SOURCE_URL = "signet://source"

const HIDDEN_KEY = "sources.signet.hidden"
const RELEASE_COUNT = 100
const STALE_AFTER_MS = 60 * 60 * 1000

export interface SignetSourceDeps {
  store: KeyValueStore
  cache: SourceCache
  getJson: GetJson
  latestLabel: () => string
  now?: () => number
}

interface Listing {
  fetchedAt: number
  releases: GHRelease[]
}

export class SignetSource {
  private readonly listings = new Map<string, Listing>()
  private readonly feeds: InstallSource[]
  private readonly now: () => number
  private readonly listeners = new Set<() => void>()
  private built: { label: string, source: Source } | null = null
  private pending: Promise<void> | null = null
  private error: SourceErrorCode | null = null

  constructor(private readonly deps: SignetSourceDeps) {
    this.now = deps.now ?? Date.now
    this.feeds = INSTALL_SOURCES.filter((source, index) => (
      INSTALL_SOURCES.findIndex(other => repo(other) === repo(source)) === index
    ))
    for (const feed of this.feeds) {
      const listing = parseListing(deps.cache.read(cacheKey(feed)))
      if (listing !== null) this.listings.set(repo(feed), listing)
    }
  }

  get entry(): SourceEntry {
    return { url: SIGNET_SOURCE_URL, source: this.source, error: this.error, loading: this.pending !== null }
  }

  get source(): Source {
    const label = this.deps.latestLabel()
    if (this.built?.label !== label) this.built = { label, source: this.build(label) }
    return this.built.source
  }

  get hidden(): boolean {
    return this.deps.store.get<boolean>(HIDDEN_KEY) === true
  }

  setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return
    this.deps.store.set(HIDDEN_KEY, hidden)
    this.notify()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async refresh(): Promise<void> {
    await this.load(this.feeds)
  }

  async refreshStale(): Promise<void> {
    await this.load(this.feeds.filter(feed => this.isStale(feed)))
  }

  private isStale(feed: InstallSource): boolean {
    const listing = this.listings.get(repo(feed))
    if (listing === undefined) return true
    const age = this.now() - listing.fetchedAt
    return age < 0 || age >= STALE_AFTER_MS
  }

  private load(feeds: InstallSource[]): Promise<void> {
    if (this.pending !== null) return this.pending
    if (feeds.length === 0) return Promise.resolve()
    this.pending = this.fetchAll(feeds).finally(() => {
      this.pending = null
      this.notify()
    })
    this.notify()
    return this.pending
  }

  private async fetchAll(feeds: InstallSource[]): Promise<void> {
    const errors = await Promise.all(feeds.map(feed => this.fetchFeed(feed)))
    this.error = errors.find(error => error !== null) ?? null
    this.built = null
  }

  private async fetchFeed(feed: InstallSource): Promise<SourceErrorCode | null> {
    let answered = false
    const getJson: GetJson = async url => {
      const result = await this.deps.getJson(url)
      answered = true
      return result
    }
    try {
      const releases = (await fetchReleases(feed, RELEASE_COUNT, getJson)).map(trimmed)
      const listing: Listing = { fetchedAt: this.now(), releases }
      this.listings.set(repo(feed), listing)
      this.deps.cache.write(cacheKey(feed), JSON.stringify(listing))
      return null
    } catch {
      return answered ? "http" : "network"
    }
  }

  private build(label: string): Source {
    return {
      url: SIGNET_SOURCE_URL,
      identifier: SIGNET_SOURCE_URL,
      name: "Signet",
      apps: INSTALL_SOURCES.map(source => signetApp(source, this.listings.get(repo(source))?.releases ?? [], label)),
    }
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

function cacheKey(feed: InstallSource): string {
  return releasesAPI(feed, RELEASE_COUNT)
}

function trimmed(release: GHRelease): GHRelease {
  return {
    tag_name: release.tag_name,
    name: release.name,
    prerelease: release.prerelease,
    draft: release.draft,
    published_at: release.published_at,
    assets: release.assets
      .filter(asset => asset.name.endsWith(".ipa"))
      .map(({ name, browser_download_url, size, updated_at }) => ({ name, browser_download_url, size, updated_at })),
  }
}

function parseListing(body: string | null): Listing | null {
  if (body === null) return null
  try {
    const listing = JSON.parse(body) as Partial<Listing> | null
    return typeof listing?.fetchedAt === "number" && Array.isArray(listing.releases) ? listing as Listing : null
  } catch {
    return null
  }
}
