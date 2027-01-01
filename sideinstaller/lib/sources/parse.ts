import type { BuildChoice } from "../builds"

export interface Screenshot {
  url: string
  width?: number
  height?: number
}

export interface SourceVersion {
  version: string
  buildVersion?: string
  date?: string
  downloadURL: string
  size?: number
  sha256?: string
  minOSVersion?: string
  maxOSVersion?: string
  notes?: string
  build?: BuildChoice
}

export interface SourceApp {
  id: string
  bundleIdentifier?: string
  name: string
  developer: string
  subtitle?: string
  description?: string
  iconURL?: string
  tint?: string
  beta: boolean
  screenshots: Screenshot[]
  versions: SourceVersion[]
}

export interface Source {
  url: string
  identifier: string
  name: string
  iconURL?: string
  tint?: string
  apps: SourceApp[]
}

export interface SourceProfile {
  name: string
  summary?: string
  iconURL?: string
}

export type SourceErrorCode = "invalidURL" | "network" | "http" | "notJSON" | "notSource" | "duplicate"

export class SourceError extends Error {
  constructor(readonly code: SourceErrorCode, readonly detail = "") {
    super(detail.length > 0 ? `${code}: ${detail}` : code)
    this.name = "SourceError"
  }
}

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function webURL(value: unknown): string | undefined {
  const candidate = text(value)
  if (candidate === undefined) return undefined
  return /^https?:\/\/[^\s/]+/i.test(candidate) ? candidate : undefined
}

function behindPatreon(url: string): boolean {
  const host = /^https?:\/\/([^/?#:]+)/i.exec(url)?.[1].toLowerCase() ?? ""
  return host === "patreon.com" || host.endsWith(".patreon.com")
}

function byteCount(value: unknown): number | undefined {
  const number = typeof value === "string" ? Number(value) : value
  return typeof number === "number" && Number.isFinite(number) && number > 0 ? Math.round(number) : undefined
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined
}

export function normalizeTint(value: unknown): string | undefined {
  const raw = text(value)?.replace(/^#/, "")
  if (raw === undefined) return undefined
  if (/^[0-9a-f]{3}$/i.test(raw)) return `#${raw.split("").map(c => c + c).join("").toUpperCase()}`
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toUpperCase()}`
  return undefined
}

function sha256(value: unknown): string | undefined {
  const raw = text(value)?.toLowerCase()
  return raw !== undefined && /^[0-9a-f]{64}$/.test(raw) ? raw : undefined
}

function screenshotOf(value: unknown): Screenshot | undefined {
  if (typeof value === "string") {
    const url = webURL(value)
    return url === undefined ? undefined : { url }
  }
  if (!isObject(value)) return undefined
  const url = webURL(value.imageURL)
  if (url === undefined) return undefined
  const shot: Screenshot = { url }
  const width = positive(value.width)
  const height = positive(value.height)
  if (width !== undefined && height !== undefined) {
    shot.width = width
    shot.height = height
  }
  return shot
}

function screenshotsOf(app: Json): Screenshot[] {
  const raw = app.screenshots
  const list = Array.isArray(raw)
    ? raw
    : isObject(raw) && Array.isArray(raw.iphone)
      ? raw.iphone
      : Array.isArray(app.screenshotURLs)
        ? app.screenshotURLs
        : []
  return list.map(screenshotOf).filter((shot): shot is Screenshot => shot !== undefined)
}

function versionOf(value: unknown): SourceVersion | undefined {
  if (!isObject(value)) return undefined
  const version = text(value.version)
  const downloadURL = webURL(value.downloadURL)
  if (version === undefined || downloadURL === undefined || behindPatreon(downloadURL)) return undefined
  const entry: SourceVersion = { version, downloadURL }
  const optional: Partial<SourceVersion> = {
    buildVersion: text(value.buildVersion),
    date: text(value.date),
    size: byteCount(value.size),
    sha256: sha256(value.sha256),
    minOSVersion: text(value.minOSVersion),
    maxOSVersion: text(value.maxOSVersion),
    notes: text(value.localizedDescription),
  }
  for (const [key, field] of Object.entries(optional)) {
    if (field !== undefined) (entry as any)[key] = field
  }
  return entry
}

function versionsOf(app: Json): SourceVersion[] {
  const listed = Array.isArray(app.versions)
    ? app.versions.map(versionOf).filter((entry): entry is SourceVersion => entry !== undefined)
    : []
  if (listed.length > 0) return listed
  const legacy = versionOf({
    version: app.version,
    date: app.versionDate,
    downloadURL: app.downloadURL,
    size: app.size,
    localizedDescription: app.versionDescription,
  })
  return legacy === undefined ? [] : [legacy]
}

function appOf(value: unknown, index: number): SourceApp | undefined {
  if (!isObject(value)) return undefined
  const bundleIdentifier = text(value.bundleIdentifier)
  const name = text(value.name)
  if (name === undefined) return undefined
  const beta = value.beta === true
  const versions = versionsOf(value)
  if (versions.length === 0) return undefined
  const app: SourceApp = {
    id: bundleIdentifier === undefined
      ? `#${index}`
      : [bundleIdentifier, name, beta ? "beta" : ""].join("|").toLowerCase(),
    name,
    developer: text(value.developerName) ?? "",
    beta,
    screenshots: screenshotsOf(value),
    versions,
  }
  const optional: Partial<SourceApp> = {
    bundleIdentifier,
    subtitle: text(value.subtitle),
    description: text(value.localizedDescription),
    iconURL: webURL(value.iconURL),
    tint: normalizeTint(value.tintColor),
  }
  for (const [key, field] of Object.entries(optional)) {
    if (field !== undefined) (app as any)[key] = field
  }
  return app
}

function describedVersions(app: SourceApp): SourceVersion[] {
  const { description } = app
  if (description === undefined) return app.versions
  return app.versions.map(version => version.notes === undefined ? { ...version, notes: description } : version)
}

function compareNumbers(a: string, b: string): number {
  const left = a.match(/\d+/g) ?? []
  const right = b.match(/\d+/g) ?? []
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = Number(left[index] ?? 0) - Number(right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

function newestFirst(versions: SourceVersion[]): SourceVersion[] {
  const dated = versions.map(version => ({ version, time: Date.parse(version.date ?? "") }))
  if (dated.some(entry => Number.isNaN(entry.time))) return versions
  return dated
    .sort((a, b) => b.time - a.time || compareNumbers(b.version.version, a.version.version))
    .map(entry => entry.version)
}

function mergeApps(entries: SourceApp[]): SourceApp {
  if (entries.length === 1) return entries[0]
  const byURL = new Map<string, SourceVersion>()
  for (const version of entries.flatMap(describedVersions)) {
    if (!byURL.has(version.downloadURL)) byURL.set(version.downloadURL, version)
  }
  return { ...entries[0], versions: newestFirst([...byURL.values()]) }
}

function rootOf(body: string): { json: Json, name: string, apps: unknown[] } {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch (error) {
    throw new SourceError("notJSON", String(error))
  }
  if (!isObject(json) || !Array.isArray(json.apps)) throw new SourceError("notSource")
  const name = text(json.name)
  if (name === undefined) throw new SourceError("notSource")
  return { json, name, apps: json.apps }
}

export function parseSourceProfile(body: string): SourceProfile {
  const { json, apps } = rootOf(body)
  const profile = profileOf(json, apps)
  if (profile === null) throw new SourceError("notSource")
  return profile
}

export function profileOf(json: Json, apps: unknown[]): SourceProfile | null {
  const name = text(json.name)
  if (name === undefined) return null
  const profile: SourceProfile = { name }
  const summary = (text(json.subtitle) ?? text(json.description))?.replace(/\s+/g, " ")
  let iconURL = webURL(json.iconURL)
  for (const app of apps) {
    if (iconURL !== undefined) break
    if (isObject(app)) iconURL = webURL(app.iconURL)
  }
  if (summary !== undefined) profile.summary = summary
  if (iconURL !== undefined) profile.iconURL = iconURL
  return profile
}

export function parseSource(body: string, url: string): Source {
  const { json, name, apps: listed } = rootOf(body)
  const groups = new Map<string, SourceApp[]>()
  listed.forEach((raw, index) => {
    const app = appOf(raw, index)
    if (app === undefined) return
    const group = groups.get(app.id)
    if (group === undefined) groups.set(app.id, [app])
    else group.push(app)
  })
  const apps = [...groups.values()].map(mergeApps)
  const source: Source = { url, identifier: text(json.identifier) ?? url, name, apps }
  const iconURL = webURL(json.iconURL)
  const tint = normalizeTint(json.tintColor)
  if (iconURL !== undefined) source.iconURL = iconURL
  if (tint !== undefined) source.tint = tint
  return source
}

export function normalizeSourceURL(input: string): string {
  let candidate = input.trim()
  const deepLink = /^(?:altstore|sidestore):\/\/source\?(.*)$/i.exec(candidate)
  if (deepLink !== null) {
    const match = /(?:^|&)url=([^&]*)/.exec(deepLink[1])
    if (match === null) throw new SourceError("invalidURL", input)
    try {
      candidate = decodeURIComponent(match[1]).trim()
    } catch {
      throw new SourceError("invalidURL", input)
    }
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) candidate = `https://${candidate}`
  if (!/^https?:\/\/[^\s/?#]+\.[^\s/?#]+(?:[/?#]\S*)?$/i.test(candidate)) throw new SourceError("invalidURL", input)
  return candidate.replace(/^https?:\/\//i, scheme => scheme.toLowerCase())
}
