import { parseSourceHead } from "./head"
import { download, type GetText, type SourceCache } from "./library"
import { SourceError, normalizeSourceURL, parseSourceProfile, type SourceProfile } from "./parse"

const PROFILE_TTL_MS = 24 * 60 * 60 * 1000
const HEAD_LANES = 48
const FULL_LANES = 4

export type GetHead = (url: string, enough: (body: string) => boolean) => Promise<{ status: number, body: string, ended: boolean }>

export interface DirectoryEntry {
  url: string
  title: string
}

export interface DirectoryProgress {
  done: number
  total: number
}

export interface SourceDirectoryDeps {
  url: string
  cache: SourceCache
  getText: GetText
  getHead: GetHead
  now?: () => number
}

interface StoredProfile extends SourceProfile {
  fetchedAt: number
  partial?: boolean
}

type Lane = (task: () => Promise<void>) => Promise<void>

export class SourceDirectory {
  private readonly profiles: Map<string, StoredProfile>
  private readonly profilesKey: string
  private readonly now: () => number
  private readonly headLane = lanes(HEAD_LANES)
  private readonly fullLane = lanes(FULL_LANES)
  private readonly heads = new Map<string, Promise<boolean>>()
  private readonly fulls = new Map<string, Promise<boolean>>()
  private unsaved = false

  constructor(private readonly deps: SourceDirectoryDeps) {
    this.profilesKey = `${deps.url}#profiles`
    this.now = deps.now ?? Date.now
    this.profiles = parseProfiles(deps.cache.read(this.profilesKey))
  }

  cached(): DirectoryEntry[] {
    const body = this.deps.cache.read(this.deps.url)
    return body === null ? [] : parseDirectory(body)
  }

  async load(): Promise<DirectoryEntry[]> {
    const body = await download(this.deps.getText, this.deps.url)
    const entries = parseDirectory(body)
    if (entries.length === 0) throw new SourceError("notSource", this.deps.url)
    this.deps.cache.write(this.deps.url, body)
    return entries
  }

  profile(url: string): SourceProfile | undefined {
    return this.profiles.get(url)
  }

  async describe(
    entries: readonly DirectoryEntry[],
    onProgress: (progress: DirectoryProgress) => void,
    stopped: () => boolean,
  ): Promise<void> {
    const pending = entries.filter(entry => !this.isFresh(entry.url))
    if (pending.length === 0 || stopped()) return
    onProgress({ done: 0, total: pending.length })
    let done = 0
    const unfinished: string[] = []
    const pass = async (urls: readonly string[], lane: Lane, running: Map<string, Promise<boolean>>, read: (url: string) => Promise<boolean>): Promise<void> => {
      await Promise.all(urls.map(url => lane(async () => {
        if (stopped()) return
        if (!this.isFresh(url) && !await once(running, url, read)) {
          unfinished.push(url)
          return
        }
        done++
        if (!stopped()) onProgress({ done, total: pending.length })
      })))
      this.saveProfiles(entries)
    }
    await pass(pending.map(entry => entry.url), this.headLane, this.heads, url => this.readHead(url))
    await pass(unfinished.splice(0), this.fullLane, this.fulls, url => this.readFull(url))
  }

  private async readHead(url: string): Promise<boolean> {
    if (this.profiles.get(url)?.partial === true) return false
    try {
      const { status, body, ended } = await this.deps.getHead(url, text => parseSourceHead(text).complete)
      if (status < 200 || status >= 300) return true
      if (ended) {
        this.keep(url, parseSourceProfile(body))
        return true
      }
      const { profile, complete } = parseSourceHead(body)
      if (profile === null) return false
      if (complete) this.keep(url, profile)
      else if (!this.profiles.has(url)) this.keep(url, profile, true)
      return complete
    } catch (error) {
      return error instanceof SourceError
    }
  }

  private async readFull(url: string): Promise<boolean> {
    try {
      this.keep(url, parseSourceProfile(await download(this.deps.getText, url)))
    } catch {
    }
    return true
  }

  private keep(url: string, profile: SourceProfile, partial = false): void {
    this.profiles.set(url, { ...profile, fetchedAt: this.now(), ...(partial ? { partial } : {}) })
    this.unsaved = true
  }

  private isFresh(url: string): boolean {
    const stored = this.profiles.get(url)
    if (stored === undefined || stored.partial === true) return false
    const age = this.now() - stored.fetchedAt
    return age >= 0 && age < PROFILE_TTL_MS
  }

  private saveProfiles(entries: readonly DirectoryEntry[]): void {
    if (!this.unsaved) return
    this.unsaved = false
    const kept: Record<string, StoredProfile> = {}
    for (const { url } of entries) {
      const stored = this.profiles.get(url)
      if (stored !== undefined) kept[url] = stored
    }
    this.deps.cache.write(this.profilesKey, JSON.stringify(kept))
  }
}

function once(running: Map<string, Promise<boolean>>, url: string, read: (url: string) => Promise<boolean>): Promise<boolean> {
  const current = running.get(url)
  if (current !== undefined) return current
  const started = read(url).finally(() => { running.delete(url) })
  running.set(url, started)
  return started
}

function lanes(width: number): Lane {
  const waiting: (() => void)[] = []
  let active = 0
  return async task => {
    if (active >= width) await new Promise<void>(resolve => { waiting.push(resolve) })
    else active++
    try {
      await task()
    } finally {
      const next = waiting.shift()
      if (next === undefined) active--
      else next()
    }
  }
}

function parseProfiles(body: string | null): Map<string, StoredProfile> {
  if (body === null) return new Map()
  try {
    const stored = Object.entries(JSON.parse(body) as Record<string, StoredProfile | null>)
    return new Map(stored.filter((item): item is [string, StoredProfile] => (
      typeof item[1]?.name === "string" && typeof item[1].fetchedAt === "number"
    )))
  } catch {
    return new Map()
  }
}

export function parseDirectory(body: string): DirectoryEntry[] {
  const urls = new Set<string>()
  for (const line of body.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const candidate = line.trim()
    if (!/^https?:\/\//i.test(candidate)) continue
    try {
      urls.add(normalizeSourceURL(candidate))
    } catch {
      continue
    }
  }
  return titled([...urls])
}

function titled(urls: string[]): DirectoryEntry[] {
  const short = distinct(urls, ownerOf)
  const long = distinct(urls, url => [ownerOf(url), fileOf(url)].filter(part => part.length > 0).join(" · "))
  return urls.map(url => ({ url, title: short.get(url) ?? long.get(url) ?? url.replace(/^https?:\/\//, "") }))
}

function distinct(urls: string[], nameOf: (url: string) => string): Map<string, string> {
  const counts = new Map<string, number>()
  for (const url of urls) counts.set(nameOf(url), (counts.get(nameOf(url)) ?? 0) + 1)
  return new Map(urls.filter(url => counts.get(nameOf(url)) === 1).map(url => [url, nameOf(url)]))
}

function partsOf(url: string): string[] {
  return url.replace(/^https?:\/\//, "").split(/[?#]/)[0].split("/").filter(part => part.length > 0)
}

function ownerOf(url: string): string {
  const [host, owner, repository] = partsOf(url)
  const onGitHub = /^(?:raw\.githubusercontent|(?:www\.)?github)\.com$/i.test(host)
  if (onGitHub && owner !== undefined && repository !== undefined) return `${owner}/${repository}`
  return host.toLowerCase().replace(/^www\./, "")
}

function fileOf(url: string): string {
  const path = partsOf(url).slice(1)
  if (path.length === 0) return ""
  const name = path[path.length - 1].replace(/\.[a-z]+$/i, "")
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}
