import { fetch, type AbortSignal } from "scripting"
import type { AdiDevice, AdiMachine, AmdHeaders, ProvisioningReply } from "../adi"
import { once, throwIfAborted } from "../async"
import { encodeUtf8, fromBase64, toBase64, type Bytes } from "../encoding"
import { fetchPlistDict } from "../http"
import { encodePlist, isPlistDict, parseXmlPlist, type PlistValue } from "../plist"
import { SapAndroidSession } from "./sap"
import { TRACK_SYNC, hardwareBinding, playbackIdentity, playbackProof, type StorePlaybackIdentity } from "./store-playback"

const STORE_USER_AGENT = "Music/6.0 Android/14 model/Pixel 8 build/1447 (dt:66)"

export interface StoreIdentity {
  guid: string
  device: AdiDevice
}

interface StoreUrls {
  finishProvisioning: string
  authenticate: string
  sapCertificate: string
  sapSetup: string
  storeFront: string
}

export interface StoreCookie {
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  sessionOnly: boolean
  expires: number
}

export interface StoreAccount {
  dsPersonId: string
  passwordToken: string
}

export interface StoreSession {
  version: 1
  protocol: "android_music"
  guid: string
  storefront: string
  userAgent: string
  account: StoreAccount
  cookies: StoreCookie[]
  authenticatedAt: number
}

export interface StoreReply {
  status: number
  headers: any
  text: string
  url: string
}

export interface StorePlayback {
  trackId: string
  guid: string
  masterUrl: string | null
  song: { [key: string]: PlistValue }
}

const BAD_CREDENTIALS: ReadonlySet<string> = new Set(["-5000", "-20101", "5020"])

export type StoreLoginFailure = "credentials" | "code" | "refused" | "cancelled"

export class StoreLoginError extends Error {
  readonly reason: StoreLoginFailure
  readonly detail: string | null

  constructor(reason: StoreLoginFailure, detail: string | null = null) {
    super(`store: login failed (${reason})`)
    this.name = "StoreLoginError"
    this.reason = reason
    this.detail = detail
  }
}

const NOT_AVAILABLE = "3076"

export class StoreUnavailableError extends Error {
  constructor() {
    super("store: song is unavailable")
    this.name = "StoreUnavailableError"
  }
}

export interface StoreChange {
  session?: StoreSession | null
  adiPb?: string
}

export interface StoreClientOptions {
  identity: StoreIdentity
  adi: AdiMachine
  session?: StoreSession | null
  promptCode?: () => Promise<string | null>
  onChange?: (change: StoreChange) => void
  log?: (line: string) => void
  now?: () => number
}

type StoreBag = { [key: string]: PlistValue }

interface SapSigner {
  sign(body: Bytes): Bytes
}

export interface StoreRequestInit {
  method?: string
  headers?: Record<string, string>
  body?: Bytes
  signal?: AbortSignal
}

interface StoreRequest extends StoreRequestInit {
  url: string
}

interface StoreLoginContext {
  guid: string
  urls: StoreUrls
  signer: SapSigner
  amdHeaders: () => Promise<Record<string, string>>
  promptCode: () => Promise<string | null>
  now?: () => number
  log?: (line: string) => void
}

interface StoreRequestContext {
  guid: string
  bag: StoreBag
  signer: SapSigner
  session: StoreSession
  amdHeaders: () => Promise<Record<string, string>>
  saveCookies: (cookies: StoreCookie[]) => void
  log?: (line: string) => void
  now?: () => number
}

function storeHeaders(): Record<string, string> {
  return {
    "User-Agent": STORE_USER_AGENT,
    "Content-Type": "application/x-apple-plist",
    "Accept-Language": "en-US",
  }
}

function plistText(value: PlistValue | undefined): string {
  if (typeof value === "string") return value
  if (typeof value === "number") return String(value)
  return ""
}

type PlistDict = { [key: string]: PlistValue }

function decodeStoreReply(text: string, label: string): PlistDict {
  const head = text.trimStart()
  const decoded = head.startsWith("{") || head.startsWith("[") ? JSON.parse(text) : parseXmlPlist(text)
  if (!isPlistDict(decoded)) throw new Error(`store: ${label} reply is not a dictionary`)
  return decoded
}

function assertStoreSuccess(decoded: PlistDict, label: string): void {
  const failures = ["failureType", "errorCode", "status"].filter(key => {
    const value = decoded[key]
    return value !== undefined && value !== null && value !== "" && value !== 0 && value !== "0"
  })
  if (decoded["m-allowed"] === false || failures.length > 0) {
    throw new Error(`store: ${label} rejected (${failures.map(key => `${key}=${plistText(decoded[key])}`).join(", ")})`)
  }
}

function blobBase64(value: PlistValue | undefined, name: string): string {
  if (value instanceof Uint8Array) return toBase64(value)
  if (typeof value === "string" && value !== "") return value
  throw new Error(`store: provisioning reply is missing ${name}`)
}

function fetchStoreBag(): Promise<StoreBag> {
  return fetchPlistDict("https://init.itunes.apple.com/bag.xml?ix=6", "store: bag", { headers: storeHeaders() })
}

function storeUrlsFromBag(bag: StoreBag): StoreUrls {
  const urls: StoreUrls = {
    finishProvisioning: plistText(bag["amd-finish-provisioning"]),
    authenticate: plistText(bag["authenticateAccount"]),
    sapCertificate: plistText(bag["sign-sap-setup-cert"]),
    sapSetup: plistText(bag["sign-sap-setup"]),
    storeFront: plistText(bag["storeFrontId"]) + plistText(bag["storefront-header-suffix"]),
  }
  for (const [name, value] of Object.entries(urls)) {
    if (value === "") throw new Error(`store: bag is missing ${name}`)
  }
  return urls
}

async function finishAdiProvisioning(urls: StoreUrls, guid: string, cpim: string): Promise<ProvisioningReply> {
  const reply = await fetchPlistDict(urls.finishProvisioning, "store: amd finish", {
    method: "POST",
    headers: storeHeaders(),
    body: encodePlist({ clientData: cpim, guid }),
  })
  return {
    settingInfo: blobBase64(reply.settingInfo, "settingInfo"),
    transportKey: blobBase64(reply.transportKey, "transportKey"),
  }
}

function normalizedDomain(domain: string): string {
  return domain.replace(/^\.+/, "").toLowerCase()
}

class StoreCookieJar {
  private cookies: StoreCookie[] = []

  get size(): number {
    return this.cookies.length
  }

  update(response: any, url: string, now: number): void {
    const host = new URL(url).hostname.toLowerCase()
    const incoming: any[] = response.cookies ?? []
    for (const cookie of incoming) {
      const name = String(cookie.name ?? "")
      const value = String(cookie.value ?? "")
      if (name === "" || /[ \t\r\n,;]/.test(name) || /[\r\n;]/.test(value)) continue
      const domain = normalizedDomain(String(cookie.domain ?? host))
      if (domain !== "apple.com" && !domain.endsWith(".apple.com")) continue
      if (host !== domain && !host.endsWith("." + domain)) continue
      const path = typeof cookie.path === "string" && cookie.path.startsWith("/") ? cookie.path : "/"
      const expires = cookie.expiresDate instanceof Date ? Math.floor(cookie.expiresDate.getTime() / 1000) : 0
      this.cookies = this.cookies.filter(existing => !(existing.name === name && existing.domain === domain && existing.path === path))
      if (expires !== 0 && expires <= now) continue
      if (this.cookies.length >= 256) throw new Error("store: too many cookies")
      this.cookies.push({
        name,
        value,
        domain,
        path,
        secure: Boolean(cookie.isSecure),
        httpOnly: Boolean(cookie.isHTTPOnly),
        sessionOnly: Boolean(cookie.isSessionOnly),
        expires,
      })
    }
  }

  header(url: string, now: number): string {
    const target = new URL(url)
    const host = target.hostname.toLowerCase()
    const path = target.pathname
    const matching = this.cookies.filter(cookie => {
      const domainMatch = host === cookie.domain || host.endsWith("." + cookie.domain)
      const pathMatch = path.startsWith(cookie.path) &&
        (path.length === cookie.path.length || cookie.path.endsWith("/") || path[cookie.path.length] === "/")
      const fresh = cookie.expires === 0 || cookie.expires > now
      return domainMatch && pathMatch && fresh
    })
    matching.sort((left, right) => right.path.length - left.path.length)
    return matching.map(cookie => `${cookie.name}=${cookie.value}`).join("; ")
  }

  list(): StoreCookie[] {
    return this.cookies.map(cookie => ({ ...cookie }))
  }

  restore(cookies: StoreCookie[]): void {
    this.cookies = cookies.map(cookie => ({ ...cookie }))
  }
}

async function openSapSession(urls: StoreUrls): Promise<SapSigner> {
  const headers = storeHeaders()
  const certReply = await fetchPlistDict(urls.sapCertificate, "store: sap certificate", { headers })
  const container = certReply["sign-sap-setup-cert"]
  if (!(container instanceof Uint8Array)) throw new Error("store: sap certificate missing")
  const session = new SapAndroidSession(container)
  const setupReply = await fetchPlistDict(urls.sapSetup, "store: sap setup", {
    method: "POST",
    headers,
    body: encodePlist({ "sign-sap-setup-buffer": session.request }),
  })
  const reply = setupReply["sign-sap-setup-buffer"]
  if (!(reply instanceof Uint8Array)) throw new Error("store: sap setup reply missing")
  session.finish(reply)
  return { sign: (body: Bytes) => session.sign(body) }
}

function validStoreAccountId(id: string): boolean {
  return id.length > 0 && id.length <= 32 && /^[0-9]+$/.test(id)
}

function actionlessStoreLogin(reply: { [key: string]: PlistValue }, host: string, path: string): boolean {
  const normalizedPath = path.endsWith("/") ? path.slice(0, -1) : path
  if (host !== "auth.itunes.apple.com" || (normalizedPath !== "/auth/v1/native" && normalizedPath !== "/auth/v1/native/fast")) return false
  if ("action" in reply) return false
  if (reply.status !== 0) return false
  if (reply["m-allowed"] !== true) return false
  const token = reply.passwordToken
  if (typeof token !== "string" || token === "") return false
  const id = reply.dsPersonId
  if (typeof id !== "string" && typeof id !== "number") return false
  if (!validStoreAccountId(typeof id === "string" ? id : String(id))) return false
  for (const key of ["failureType", "errorCode"]) {
    const code = reply[key]
    if (code !== undefined && code !== null && code !== "" && code !== "0" && !(typeof code === "number" && code === 0)) return false
  }
  return reply.customerMessage !== "MZFinance.BadLogin.Configurator_message"
}

function acceptedStoreLogin(reply: { [key: string]: PlistValue }, host: string, path: string): boolean {
  const action = reply.action
  if (isPlistDict(action) && action.kind === "SetUserAndReset" && reply["m-allowed"] === true) return true
  return actionlessStoreLogin(reply, host, path)
}

async function loginAndroidMusic(ctx: StoreLoginContext, email: string, password: string): Promise<StoreSession> {
  const log = ctx.log ?? (() => {})
  const now = (): number => Math.floor((ctx.now ? ctx.now() : Date.now()) / 1000)
  if (email === "" || password === "") throw new Error("store: email and password are required")
  const jar = new StoreCookieJar()
  let url = ctx.urls.authenticate
  let code = ""
  let retried = false
  let redirects = 0
  for (;;) {
    const attempt = code === "" && !retried ? "1" : "2"
    const body = encodePlist({
      attempt,
      appleId: email,
      password: password + code,
      rmp: "0",
      createSession: "true",
      why: "signIn",
      guid: ctx.guid,
    })
    const headers: Record<string, string> = {
      ...storeHeaders(),
      "X-Apple-Store-Front": ctx.urls.storeFront,
      ...(await ctx.amdHeaders()),
    }
    const cookie = jar.header(url, now())
    if (cookie !== "") headers["Cookie"] = cookie
    headers["X-Apple-ActionSignature"] = toBase64(ctx.signer.sign(encodeUtf8(body)))
    log(`store: login attempt=${attempt} twoFactor=${code === "" ? "no" : "yes"} url=${url}`)
    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      timeout: 30,
      handleRedirect: async () => null,
    })
    jar.update(response, url, now())
    if (response.status === 302 || response.status === 307) {
      const location = response.headers.get("location")
      if (location === null || redirects >= 3) throw new Error("store: invalid login redirect")
      redirects += 1
      url = location.startsWith("/") && !location.startsWith("//") ? `https://${new URL(url).host}${location}` : location
      log(`store: redirect to ${url}`)
      continue
    }
    if (response.status !== 200) throw new Error(`store: login HTTP ${response.status}`)
    const text = await response.text()
    log(`store: login HTTP ${response.status} bytes=${text.length} cookies=${jar.size}`)
    const decoded = decodeStoreReply(text, "login")
    if (acceptedStoreLogin(decoded, new URL(url).hostname, new URL(url).pathname) &&
      decoded.dsPersonId !== undefined && typeof decoded.passwordToken === "string") {
      const storefront = response.headers.get("x-set-apple-store-front") ?? ctx.urls.storeFront
      return {
        version: 1,
        protocol: "android_music",
        guid: ctx.guid,
        storefront,
        userAgent: STORE_USER_AGENT,
        account: { dsPersonId: plistText(decoded.dsPersonId), passwordToken: decoded.passwordToken },
        cookies: jar.list(),
        authenticatedAt: now(),
      }
    }
    const failure = plistText(decoded.failureType)
    const errorCode = plistText(decoded.errorCode)
    const customerMessage = typeof decoded.customerMessage === "string" ? decoded.customerMessage : ""
    log(`store: login reply status=${plistText(decoded.status)} failureType=${failure} errorCode=${errorCode} customerMessage=${customerMessage}`)
    const verificationRequired = errorCode === "-22947" ||
      (failure === "" && customerMessage === "MZFinance.BadLogin.Configurator_message")
    if (verificationRequired) {
      if (code !== "") throw new StoreLoginError("code")
      const received = await ctx.promptCode()
      if (received === null) throw new StoreLoginError("cancelled")
      const normalized = received.replace(/\s+/g, "")
      if (!/^[0-9]{6}$/.test(normalized)) throw new StoreLoginError("code")
      code = normalized
      continue
    }
    if (failure === "-5000" && !retried && code === "") {
      retried = true
      continue
    }
    const codes = [errorCode, failure].filter(value => value !== "" && value !== "0")
    if (codes.some(value => BAD_CREDENTIALS.has(value))) throw new StoreLoginError(code === "" ? "credentials" : "code")
    throw new StoreLoginError("refused", codes[0] ?? null)
  }
}

async function storeRequest(ctx: StoreRequestContext, request: StoreRequest): Promise<StoreReply> {
  const log = ctx.log ?? (() => {})
  const now = (): number => Math.floor((ctx.now ? ctx.now() : Date.now()) / 1000)
  const session = ctx.session
  const method = request.method ?? "GET"
  const body = request.body ?? new Uint8Array(0)
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new Error("store: unsupported HTTP method")
  if (body.length > 1024 * 1024) throw new Error("store: request body too large")
  if ((method === "GET" || method === "HEAD") && body.length > 0) throw new Error("store: GET body not allowed")
  let url = request.url
  if (!url.includes("://")) {
    const target = ctx.bag[url]
    if (typeof target !== "string") throw new Error(`store: unknown bag endpoint ${url}`)
    url = target
  }
  if (session.protocol !== "android_music") throw new Error("store: unsupported session protocol")
  if (session.guid !== ctx.guid) throw new Error("store: session belongs to another device")
  const custom: Record<string, string> = {}
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    const lower = name.toLowerCase()
    if (["x-token", "x-dsid", "cookie", "x-apple-actionsignature", "x-apple-amd", "x-apple-amd-m"].includes(lower)) continue
    custom[name] = value
  }
  const jar = new StoreCookieJar()
  jar.restore(session.cookies)
  let redirects = 0
  for (;;) {
    throwIfAborted(request.signal)
    const headers: Record<string, string> = {
      ...storeHeaders(),
      ...(await ctx.amdHeaders()),
      ...custom,
      "User-Agent": session.userAgent,
      "X-Dsid": session.account.dsPersonId,
      "X-Token": session.account.passwordToken,
      "X-Apple-Store-Front": session.storefront,
    }
    const cookie = jar.header(url, now())
    if (cookie !== "") headers["Cookie"] = cookie
    headers["X-Apple-ActionSignature"] = toBase64(ctx.signer.sign(body))
    log(`store: request ${method} ${new URL(url).hostname}${new URL(url).pathname}`)
    const response = await fetch(url, {
      method,
      headers,
      body: body.length === 0 ? undefined : body,
      timeout: 30,
      signal: request.signal,
      handleRedirect: async () => null,
    })
    jar.update(response, url, now())
    ctx.saveCookies(jar.list())
    const status: number = response.status
    const redirect = status === 307 || status === 308 ||
      ((method === "GET" || method === "HEAD") && (status === 301 || status === 302 || status === 303))
    if (redirect) {
      const location = response.headers.get("location")
      if (location === null || redirects >= 3) throw new Error("store: invalid request redirect")
      redirects += 1
      url = location.startsWith("/") && !location.startsWith("//") ? `${new URL(url).origin}${location}` : location
      continue
    }
    return { status, headers: response.headers, text: await response.text(), url }
  }
}

async function exchangeMusicToken(ctx: StoreRequestContext, developerToken: string): Promise<string> {
  const body = encodeUtf8(JSON.stringify({
    guid: ctx.session.guid,
    assertion: developerToken,
    "tcc-acceptance-date": String(Date.now()),
  }))
  const reply = await storeRequest(ctx, {
    url: "createMusicToken",
    method: "POST",
    headers: {
      "Accept": "application/json",
      "Content-Type": "application/json; charset=UTF-8",
      "X-Apple-Requesting-Bundle-Id": "com.apple.android.music",
      "X-Apple-Requesting-Bundle-Version": ctx.session.userAgent,
    },
    body,
  })
  if (reply.status !== 200) throw new Error(`store: music token HTTP ${reply.status}`)
  const decoded = decodeStoreReply(reply.text, "music token")
  assertStoreSuccess(decoded, "music token")
  if (decoded.errorMessageKey === "MZFinance.NoFairplayTokenFailureKey" ||
    decoded.customerMessage === "MZFinance.NoFairplayTokenFailureKey_message") {
    throw new Error("store: music token reply reports a missing FairPlay token")
  }
  const direct = decoded.music_token
  const token = typeof direct === "string" && direct !== "" ? direct : decoded.token
  if (typeof token !== "string" || token === "") throw new Error("store: music token reply has no token")
  if (!/^[\x21-\x7e]+$/.test(token) || token.includes(";") || token.includes(" ")) throw new Error("store: music token is invalid")
  return token
}

function httpsString(value: PlistValue | undefined): string | null {
  return typeof value === "string" && value.startsWith("https://") ? value : null
}

async function getStorePlayback(ctx: StoreRequestContext, playback: StorePlaybackIdentity, trackId: string, signal?: AbortSignal): Promise<PlistDict> {
  if (!/^[0-9]{1,20}$/.test(trackId)) throw new Error("store: playback requires a numeric catalog song ID")
  const body = encodePlist({
    salableAdamId: trackId,
    price: "0",
    pricingParameters: "SUBS",
    productType: "S",
    guid: playback.guid,
    sbsync: toBase64(playbackProof(playback, TRACK_SYNC)),
  })
  const reply = await storeRequest(ctx, {
    url: "subDownload",
    method: "POST",
    headers: { "Content-Type": "application/x-apple-plist", "Accept": "*/*" },
    body: encodeUtf8(body),
    signal,
  })
  if (reply.status !== 200) throw new Error(`store: playback HTTP ${reply.status}`)
  const decoded = decodeStoreReply(reply.text, "playback")
  if (plistText(decoded.failureType) === NOT_AVAILABLE) throw new StoreUnavailableError()
  assertStoreSuccess(decoded, "playback")
  const songs: PlistValue[] = Array.isArray(decoded.songList) ? decoded.songList : []
  for (const song of songs) {
    if (isPlistDict(song) && String(song.songId) === trackId) return song
  }
  throw new Error("store: playback did not include the requested song")
}

function sameCookies(left: StoreCookie[], right: StoreCookie[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export class StoreClient {
  private readonly identity: StoreIdentity
  private readonly adi: AdiMachine
  private readonly promptCode: () => Promise<string | null>
  private readonly onChange: (change: StoreChange) => void
  private readonly log: (line: string) => void
  private readonly now: () => number
  private current: StoreSession | null
  private readonly bag = once(() => fetchStoreBag())
  private readonly urls = once(async () => storeUrlsFromBag(await this.bag.get()))
  private readonly signer = once(async () => openSapSession(await this.urls.get()))
  private readonly playbackId = once(() => this.loadPlayback())
  private provisioning: Promise<void> | null = null

  constructor(options: StoreClientOptions) {
    this.identity = options.identity
    this.adi = options.adi
    this.promptCode = options.promptCode ?? (async () => null)
    this.onChange = options.onChange ?? (() => {})
    this.log = options.log ?? (() => {})
    this.now = options.now ?? (() => Date.now())
    this.current = options.session ?? null
  }

  get session(): StoreSession | null {
    return this.current
  }

  async login(email: string, password: string): Promise<StoreSession> {
    const session = await loginAndroidMusic({
      guid: this.identity.guid,
      urls: await this.urls.get(),
      signer: await this.signer.get(),
      amdHeaders: this.amdHeaders,
      promptCode: this.promptCode,
      now: this.now,
      log: this.log,
    }, email, password)
    this.current = session
    this.playbackId.reset()
    this.onChange({ session })
    return session
  }

  logout(): void {
    this.current = null
    this.playbackId.reset()
    this.onChange({ session: null })
  }

  async createMusicToken(developerToken: string): Promise<string> {
    return exchangeMusicToken(await this.requestContext(), developerToken)
  }

  async playback(trackId: string, signal?: AbortSignal): Promise<StorePlayback> {
    const identity = await this.playbackId.get()
    const song = await getStorePlayback(await this.requestContext(), identity, trackId, signal)
    return {
      trackId,
      guid: identity.guid,
      masterUrl: httpsString(song["mp-hls-playlist-url"]) ?? httpsString(song["hls-playlist-url"]),
      song,
    }
  }

  async request(url: string, init: StoreRequestInit = {}): Promise<StoreReply> {
    return storeRequest(await this.requestContext(), { ...init, url })
  }

  private readonly amdHeaders = async (): Promise<Record<string, string>> => {
    const minted = await this.mint()
    return { "X-Apple-AMD": minted.otp, "X-Apple-AMD-M": minted.mid }
  }

  private async mint(): Promise<AmdHeaders> {
    const minted = await this.adi.mint()
    if (minted !== null) return minted
    if (this.provisioning === null) {
      this.provisioning = this.provision().finally(() => {
        this.provisioning = null
      })
    }
    await this.provisioning
    const retried = await this.adi.mint()
    if (retried === null) throw new Error("store: ADI is not ready after provisioning")
    return retried
  }

  private saveCookies(owner: StoreSession, cookies: StoreCookie[]): void {
    const session = this.current
    if (session === null || session.authenticatedAt !== owner.authenticatedAt || sameCookies(session.cookies, cookies)) return
    const updated: StoreSession = { ...session, cookies }
    this.current = updated
    this.onChange({ session: updated })
  }

  private async provision(): Promise<void> {
    this.log("store: provisioning ADI")
    const urls = await this.urls.get()
    const adiPb = await this.adi.provision(cpim => finishAdiProvisioning(urls, this.identity.guid, cpim))
    this.onChange({ adiPb })
  }

  private async loadPlayback(): Promise<StorePlaybackIdentity> {
    const session = this.requireSession()
    const minted = await this.mint()
    return playbackIdentity(
      hardwareBinding(this.identity.device.identifier, this.identity.guid),
      session.account.dsPersonId,
      fromBase64(minted.mid),
    )
  }

  private requireSession(): StoreSession {
    if (this.current === null) throw new Error("store: not logged in")
    return this.current
  }

  private async requestContext(): Promise<StoreRequestContext> {
    const session = this.requireSession()
    return {
      guid: this.identity.guid,
      bag: await this.bag.get(),
      signer: await this.signer.get(),
      session,
      amdHeaders: this.amdHeaders,
      saveCookies: (cookies: StoreCookie[]) => this.saveCookies(session, cookies),
      log: this.log,
      now: this.now,
    }
  }
}
