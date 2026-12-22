import { download, type GetText, type SourceCache } from "./library"
import { SourceError, normalizeSourceURL, parseSourceProfile, type SourceProfile } from "./parse"

const PROFILE_TTL_MS = 24 * 60 * 60 * 1000
const CONCURRENCY = 4
const SAVE_EVERY = 12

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
  now?: () => number
}

interface StoredProfile extends SourceProfile {
  fetchedAt: number
}

export class SourceDirectory {
  private readonly profiles: Map<string, StoredProfile>
  private readonly profilesKey: string
  private readonly now: () => number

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
    let next = 0
    let done = 0
    let unsaved = 0
    const save = (): void => {
      if (unsaved === 0) return
      unsaved = 0
      this.saveProfiles(entries)
    }
    const worker = async (): Promise<void> => {
      while (next < pending.length && !stopped()) {
        const { url } = pending[next++]
        try {
          const profile = parseSourceProfile(await download(this.deps.getText, url))
          this.profiles.set(url, { ...profile, fetchedAt: this.now() })
          if (++unsaved >= SAVE_EVERY) save()
        } catch {
        }
        done++
        if (!stopped()) onProgress({ done, total: pending.length })
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    save()
  }

  private isFresh(url: string): boolean {
    const stored = this.profiles.get(url)
    if (stored === undefined) return false
    const age = this.now() - stored.fetchedAt
    return age >= 0 && age < PROFILE_TTL_MS
  }

  private saveProfiles(entries: readonly DirectoryEntry[]): void {
    const kept: Record<string, StoredProfile> = {}
    for (const { url } of entries) {
      const stored = this.profiles.get(url)
      if (stored !== undefined) kept[url] = stored
    }
    this.deps.cache.write(this.profilesKey, JSON.stringify(kept))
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
