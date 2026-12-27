import { fetch, type AbortSignal } from "scripting"
import { once, sleep, throwIfAborted } from "../async"
import { retryableStatus } from "../http"
import { fetchDeveloperToken, isDeveloperTokenUsable } from "./developer-token"

const AMP_HOST = "amp-api.music.apple.com"
const AMP_URL = `https://${AMP_HOST}`
const GET_BACKOFF_MS = [200, 600]
const WEBPLAYBACK_URL = "https://play.itunes.apple.com/WebObjects/MZPlay.woa/wa/webPlayback"

export interface AmpCache {
  developerToken(): string | null
  saveDeveloperToken(token: string | null): void
  storefront(): string | null
  saveStorefront(id: string | null): void
}

interface AmpTokens {
  developer: string
  media: string
}

export interface AmpClientOptions {
  cache?: AmpCache
  mediaToken: (developerToken: string) => Promise<string>
  refreshMediaToken: (developerToken: string) => Promise<string>
  language?: string
  log?: (line: string) => void
}

export interface AmpLyricsOptions {
  language?: string
  syllable?: boolean
}

export interface AmpPage {
  items: any[]
  next: string | null
  total: number | null
}

export type AmpQuery = Record<string, string | number>

export interface AmpReader {
  readonly language: string
  storefront(): Promise<string>
  get(path: string, query?: AmpQuery, signal?: AbortSignal): Promise<any | null>
  page(pathOrNext: string, query?: AmpQuery, signal?: AbortSignal): Promise<AmpPage>
}

export class AmpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = "AmpError"
    this.status = status
  }
}

function extractTtml(json: any): string | null {
  const attributes = json?.data?.[0]?.attributes
  if (attributes === null || attributes === undefined) return null
  if (typeof attributes.ttml === "string" && attributes.ttml !== "") return attributes.ttml
  const localizations = attributes.ttmlLocalizations
  if (typeof localizations === "string" && localizations !== "") return localizations
  if (localizations !== null && typeof localizations === "object") {
    for (const value of Object.values(localizations)) {
      if (typeof value === "string" && value !== "") return value
    }
  }
  return null
}

function ampUrl(path: string, query: AmpQuery): string {
  const url = new URL(path, `${AMP_URL}/`)
  if (url.protocol !== "https:" || url.host !== AMP_HOST) throw new Error("amp: refusing non-AMP URL")
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value))
  return url.href
}

export class AmpClient implements AmpReader {
  readonly language: string
  private readonly options: AmpClientOptions
  private readonly log: (line: string) => void
  private readonly developerToken = once(() => this.loadDeveloperToken())
  private readonly mediaToken = once(() => this.loadMediaToken())
  private readonly storefrontId = once(() => this.loadStorefront())
  private mintMedia = false
  private mintedToken: string | null = null
  private account = 0

  constructor(options: AmpClientOptions) {
    this.options = options
    this.language = options.language ?? "en-US"
    this.log = options.log ?? (() => {})
  }

  resetAccount(): void {
    this.account += 1
    this.mintMedia = false
    this.mintedToken = null
    this.mediaToken.reset()
    this.storefrontId.reset()
    this.options.cache?.saveStorefront(null)
  }

  storefront(): Promise<string> {
    return this.storefrontId.get()
  }

  async lyricsTtml(trackId: string, options: AmpLyricsOptions = {}, signal?: AbortSignal): Promise<string | null> {
    if (!/^[0-9]{1,20}$/.test(trackId)) throw new Error("amp: lyrics requires a numeric catalog song ID")
    const storefront = await this.storefront()
    const endpoint = options.syllable === true ? "syllable-lyrics" : "lyrics"
    const query: AmpQuery = {}
    if (options.language !== undefined) query.l = options.language
    const json = await this.get(`/v1/catalog/${storefront}/songs/${trackId}/${endpoint}`, query, signal)
    return json === null ? null : extractTtml(json)
  }

  async get(path: string, query: AmpQuery = {}, signal?: AbortSignal): Promise<any | null> {
    const url = ampUrl(path, query)
    let response = await this.send(url, "GET", undefined, signal)
    for (const delay of GET_BACKOFF_MS) {
      if (!retryableStatus(response.status)) break
      this.log(`amp: HTTP ${response.status}, retrying`)
      await sleep(delay, signal)
      response = await this.send(url, "GET", undefined, signal)
    }
    if (response.status === 404) return null
    if (response.status !== 200) throw new AmpError(response.status, `amp: HTTP ${response.status}`)
    const json = await response.json()
    if (Array.isArray(json?.errors) && json.errors.length > 0) throw new AmpError(200, "amp: API reported errors")
    return json
  }

  async page(pathOrNext: string, query: AmpQuery = {}, signal?: AbortSignal): Promise<AmpPage> {
    const json = await this.get(pathOrNext, query, signal)
    if (json === null) throw new AmpError(404, "amp: collection not found")
    return pageOf(json)
  }

  async webPlayback(body: Record<string, string>, signal?: AbortSignal): Promise<any> {
    const response = await this.send(WEBPLAYBACK_URL, "POST", JSON.stringify({ ...body, language: this.language }), signal)
    if (response.status !== 200) throw new AmpError(response.status, `amp: webPlayback HTTP ${response.status}`)
    const json = await response.json()
    if (json?.dialog) throw new AmpError(200, "amp: webPlayback was rejected")
    return json
  }

  private async loadDeveloperToken(): Promise<string> {
    const cached = this.options.cache?.developerToken() ?? null
    if (cached !== null && isDeveloperTokenUsable(cached)) return cached
    const token = await fetchDeveloperToken()
    this.options.cache?.saveDeveloperToken(token)
    return token
  }

  private async loadMediaToken(): Promise<string> {
    const developerToken = await this.developerToken.get()
    if (!this.mintMedia) return this.options.mediaToken(developerToken)
    const token = await this.options.refreshMediaToken(developerToken)
    this.mintMedia = false
    this.mintedToken = token
    return token
  }

  private async loadStorefront(): Promise<string> {
    const cached = this.options.cache?.storefront() ?? null
    if (cached === null) return this.fetchStorefront()
    this.fetchStorefront().catch(() => {})
    return cached
  }

  private async fetchStorefront(): Promise<string> {
    const account = this.account
    const json = await this.get("/v1/me/storefront")
    const id = json?.data?.[0]?.id
    if (typeof id !== "string" || id === "") throw new Error("amp: no storefront")
    const storefront = id.toLowerCase()
    if (account === this.account) this.options.cache?.saveStorefront(storefront)
    return storefront
  }

  private async send(url: string, method: "GET" | "POST", body: string | undefined, signal?: AbortSignal): Promise<any> {
    throwIfAborted(signal)
    const attempt = (tokens: AmpTokens) => fetch(url, { method, body, headers: this.headers(tokens, body !== undefined), timeout: 30, signal })
    let tokens = await this.tokens()
    let response = await attempt(tokens)
    if (response.status === 401) {
      this.log("amp: HTTP 401, refreshing developer token")
      this.renewDeveloperToken(tokens.developer)
      tokens = await this.tokens()
      response = await attempt(tokens)
    }
    if ((response.status === 401 || response.status === 403) && tokens.media !== this.mintedToken) {
      this.log(`amp: HTTP ${response.status}, refreshing tokens`)
      if (response.status === 403) this.renewDeveloperToken(tokens.developer)
      if (this.mediaToken.invalidate(tokens.media)) this.mintMedia = true
      response = await attempt(await this.tokens())
    }
    return response
  }

  private async tokens(): Promise<AmpTokens> {
    const [developer, media] = await Promise.all([this.developerToken.get(), this.mediaToken.get()])
    return { developer, media }
  }

  private renewDeveloperToken(rejected: string): void {
    if (this.developerToken.invalidate(rejected)) this.options.cache?.saveDeveloperToken(null)
  }

  private headers(tokens: AmpTokens, json: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${tokens.developer}`,
      origin: "https://music.apple.com",
      accept: "application/json",
      cookie: `media-user-token=${tokens.media}`,
    }
    if (json) headers["content-type"] = "application/json"
    return headers
  }
}

function pageOf(json: any): AmpPage {
  const items = json?.data
  if (!Array.isArray(items)) throw new Error("amp: pagination response has no data list")
  const next = json.next
  if (next !== undefined && next !== null && (typeof next !== "string" || next === "")) throw new Error("amp: invalid pagination cursor")
  const total = json.meta?.total
  return { items, next: typeof next === "string" ? next : null, total: Number.isInteger(total) ? total : null }
}
