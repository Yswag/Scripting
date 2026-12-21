import { AbortController } from "scripting"
import type { CodeDelivery } from "../telegram/login"
import { parseTelegramLink, channelKey, postKey } from "../telegram/links"
import type {
  TelegramGateway,
  SaveMode,
  TransferProgress,
  Destination,
  DestinationChoice,
  TopicChoice,
  PostSummary,
} from "./gateway"
import type { ClipboardPort } from "./clipboard"
import { loginErrorOf, saveErrorOf } from "./errors"
import type { ErrorKey, UiError } from "./errors"

export type Mode = "login" | "main"
export type Connection = "installing" | "connecting" | "connected" | "offline"
export type LoginStep = "phone" | "code" | "password"
export type LoginActivity = "sending" | "verifying" | null

export interface LoginState {
  step: LoginStep
  draft: string
  phone: string
  codeHash: string
  delivery: CodeDelivery
  codeLength: number
  passwordHint: string | null
  activity: LoginActivity
  error: UiError | null
}

export type Forwarding = "idle" | "waitingConnection" | "sending" | "cancelling"

export interface SavedReceipt {
  savedId: number | null
  destination: Destination | null
  at: number
}

export interface PostPreview extends PostSummary {
  thumb: UIImage | null
}

export interface MainState {
  link: string
  channelTitle: string | null
  post: PostPreview | null
  postLoading: boolean
  forwarding: Forwarding
  cancellable: boolean
  progress: TransferProgress | null
  error: UiError | null
  saved: SavedReceipt | null
  clipboardReady: boolean
}

export interface AppState {
  mode: Mode
  connection: Connection
  username: string | null
  saveMode: SaveMode
  destination: Destination | null
  login: LoginState
  main: MainState
}

type Listener = (state: AppState) => void

const PHONE_MIN = 7
const PHONE_MAX = 15
const CODE_FALLBACK_MAX = 8

export function isForwardable(link: string): boolean {
  const parsed = parseTelegramLink(link)
  return parsed?.kind === "channelPost" || parsed?.kind === "privatePost"
}

function isPasswordNeeded(e: unknown): boolean {
  const s = String(e)
  const anyE = e as any
  return (
    s.includes("SESSION_PASSWORD_NEEDED") ||
    anyE?.name === "SessionPasswordNeededError" ||
    anyE?.constructor?.name === "SessionPasswordNeededError"
  )
}

function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("cancelled"))))
}

function freshLogin(): LoginState {
  return {
    step: "phone",
    draft: "",
    phone: "",
    codeHash: "",
    delivery: "other",
    codeLength: 0,
    passwordHint: null,
    activity: null,
    error: null,
  }
}

function freshMain(): MainState {
  return {
    link: "",
    channelTitle: null,
    post: null,
    postLoading: false,
    forwarding: "idle",
    cancellable: false,
    progress: null,
    error: null,
    saved: null,
    clipboardReady: false,
  }
}

export class AppStore {
  private state: AppState
  private listeners = new Set<Listener>()
  #client: unknown = null
  #clientPromise: Promise<unknown> | null = null
  #connecting: Promise<unknown> | null = null
  #titles = new Map<string, string>()
  #posts = new Map<string, PostPreview>()
  #postLookups = new Set<string>()
  #destinationChoices: Promise<DestinationChoice[]> | null = null
  #saveAbort: AbortController | null = null
  private generation = 0

  constructor(
    private readonly gateway: TelegramGateway,
    private readonly clipboard: ClipboardPort,
  ) {
    const loggedIn = gateway.hasSession()
    this.state = {
      mode: loggedIn ? "main" : "login",
      connection: "connecting",
      username: loggedIn ? gateway.storedUsername() : null,
      saveMode: gateway.saveMode(),
      destination: loggedIn ? gateway.destination() : null,
      login: freshLogin(),
      main: freshMain(),
    }
  }

  getState(): AppState {
    return this.state
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l(this.state)
  }

  private setLogin(patch: Partial<LoginState>): void {
    this.set({ login: { ...this.state.login, ...patch } })
  }

  private setMain(patch: Partial<MainState>): void {
    this.set({ main: { ...this.state.main, ...patch } })
  }

  async start(): Promise<void> {
    try {
      await this.ensureConnected()
    } catch {}
  }

  private getClient(): Promise<unknown> {
    if (this.#client) return Promise.resolve(this.#client)
    if (!this.#clientPromise) {
      const generation = this.generation
      this.#clientPromise = this.gateway.createClient().then(
        (c) => {
          if (generation === this.generation) this.#client = c
          return c
        },
        (e) => {
          if (generation === this.generation) this.#clientPromise = null
          throw e
        },
      )
    }
    return this.#clientPromise
  }

  private ensureConnected(): Promise<unknown> {
    if (this.state.connection === "connected" && this.#client) return Promise.resolve(this.#client)
    if (!this.#connecting) {
      this.#connecting = this.connect().finally(() => {
        this.#connecting = null
      })
    }
    return this.#connecting
  }

  private async connect(): Promise<unknown> {
    const generation = this.generation
    this.set({ connection: "connecting" })
    try {
      if (!this.#client && !(await this.gateway.runtimeReady())) {
        this.set({ connection: "installing" })
        await this.gateway.installRuntime()
        if (generation !== this.generation) throw new Error("stale connection")
        this.set({ connection: "connecting" })
      }
      const client = await this.getClient()
      if (this.state.mode === "main") await this.gateway.connectStored(client)
      else await this.gateway.connect(client)
      if (generation !== this.generation) throw new Error("stale connection")
      this.set({ connection: "connected" })
      return client
    } catch (e) {
      if (generation === this.generation) this.set({ connection: "offline" })
      throw e
    }
  }

  setLink(value: string): void {
    if (this.state.main.forwarding !== "idle") return
    const parsed = isForwardable(value) ? parseTelegramLink(value) : null
    const channel = channelKey(parsed)
    const key = postKey(parsed)
    const post = key ? this.#posts.get(key) ?? null : null
    const channelTitle = post?.channelTitle ?? (channel ? this.#titles.get(channel) ?? null : null)
    const lookup = channel !== null && key !== null && !post && this.state.mode === "main"
    this.setMain({ link: value, channelTitle, post, postLoading: lookup, error: null, saved: null })
    if (lookup) void this.lookupPost(value.trim(), key!, channel!)
  }

  private currentPostKey(): string | null {
    const { link } = this.state.main
    return isForwardable(link) ? postKey(parseTelegramLink(link)) : null
  }

  private async lookupPost(link: string, key: string, channel: string): Promise<void> {
    if (this.#postLookups.has(key)) return
    const generation = this.generation
    const current = () => generation === this.generation && this.currentPostKey() === key
    this.#postLookups.add(key)
    try {
      const client = await this.ensureConnected()
      const found = await this.gateway.lookupPost(client, link)
      if (generation !== this.generation) return
      const post: PostPreview = { ...found.summary, thumb: null }
      this.#posts.set(key, post)
      if (post.channelTitle) this.#titles.set(channel, post.channelTitle)
      if (current()) this.setMain({ post, postLoading: false, channelTitle: post.channelTitle ?? this.state.main.channelTitle })
      const thumb = found.thumbnail ? await found.thumbnail() : null
      if (generation !== this.generation || !thumb) return
      const withThumb: PostPreview = { ...post, thumb }
      this.#posts.set(key, withThumb)
      if (current()) this.setMain({ post: withThumb })
    } catch {
      if (current()) this.setMain({ postLoading: false })
    } finally {
      this.#postLookups.delete(key)
    }
  }

  setSaveMode(mode: SaveMode): void {
    if (mode === this.state.saveMode) return
    this.gateway.setSaveMode(mode)
    this.set({ saveMode: mode })
  }

  setDestination(dest: Destination | null): void {
    this.gateway.setDestination(dest)
    this.set({ destination: dest })
  }

  listDestinations(refresh = false): Promise<DestinationChoice[]> {
    if (refresh || !this.#destinationChoices) {
      const generation = this.generation
      const pending = this.ensureConnected().then((client) => this.gateway.listDestinations(client))
      this.#destinationChoices = pending
      pending.catch(() => {
        if (generation === this.generation && this.#destinationChoices === pending) this.#destinationChoices = null
      })
    }
    return this.#destinationChoices
  }

  async listTopics(choice: DestinationChoice): Promise<TopicChoice[]> {
    const client = await this.ensureConnected()
    return this.gateway.listTopics(client, choice)
  }

  async save(): Promise<void> {
    const { link, forwarding } = this.state.main
    if (forwarding !== "idle" || this.state.mode !== "main") return
    if (!isForwardable(link)) return
    const target = link.trim()
    const mode = this.state.saveMode
    const destination = this.state.destination
    const abort = new AbortController()
    this.#saveAbort = abort
    this.setMain({
      error: null,
      saved: null,
      progress: null,
      forwarding: this.state.connection === "connected" ? "sending" : "waitingConnection",
      cancellable: mode === "reupload",
    })
    try {
      const client = await Promise.race([this.ensureConnected(), untilAborted(abort.signal)])
      this.setMain({ forwarding: "sending" })
      const res = await this.gateway.save(client, target, mode, destination, (p) => this.reportProgress(p), abort.signal)
      this.setMain({
        link: "",
        channelTitle: null,
        post: null,
        postLoading: false,
        forwarding: "idle",
        cancellable: false,
        progress: null,
        saved: { savedId: res.savedId, destination, at: Date.now() },
      })
    } catch (e) {
      this.setMain({ forwarding: "idle", cancellable: false, progress: null, error: abort.signal.aborted ? null : saveErrorOf(e) })
    } finally {
      if (this.#saveAbort === abort) this.#saveAbort = null
    }
  }

  cancelSave(): void {
    if (!this.state.main.cancellable || !this.#saveAbort) return
    this.setMain({ forwarding: "cancelling", cancellable: false })
    this.#saveAbort.abort()
  }

  private reportProgress(p: TransferProgress): void {
    const prev = this.state.main.progress
    const pct = (x: TransferProgress | null) => (x && x.total > 0 ? Math.floor((x.done / x.total) * 100) : -1)
    if (prev && prev.total === p.total && pct(prev) === pct(p)) return
    this.setMain({ progress: p })
  }

  dismissReceipt(): void {
    if (this.state.main.saved) this.setMain({ saved: null })
  }

  async checkClipboard(): Promise<void> {
    if (this.state.mode !== "main") return
    if (!this.clipboard.granted()) return this.setMain({ clipboardReady: false })
    try {
      if (!(await this.clipboard.hasLink())) return this.setMain({ clipboardReady: false })
      const count = await this.clipboard.changeCount()
      this.setMain({ clipboardReady: count !== this.clipboard.consumedCount() })
    } catch {
      this.setMain({ clipboardReady: false })
    }
  }

  async pasteFromClipboard(): Promise<void> {
    if (this.state.main.forwarding !== "idle") return
    try {
      if (!(await this.clipboard.ensureAccess())) return
      this.clipboard.markGranted(true)
      const text = await this.clipboard.readString()
      this.clipboard.markConsumed(await this.clipboard.changeCount())
      this.setMain({ clipboardReady: false })
      if (text) this.setLink(text.trim())
    } catch {
      this.setMain({ clipboardReady: false })
    }
  }

  setLoginDraft(value: string): void {
    const { step, codeLength, activity } = this.state.login
    if (activity) return
    let draft = value
    if (step === "phone") draft = value.replace(/\D/g, "").slice(0, PHONE_MAX)
    if (step === "code") draft = value.replace(/\D/g, "").slice(0, codeLength || CODE_FALLBACK_MAX)
    this.setLogin({ draft, error: null })
    if (step === "code" && codeLength > 0 && draft.length === codeLength) void this.submitLogin()
  }

  async submitLogin(): Promise<void> {
    const { step, activity } = this.state.login
    if (activity || this.state.mode !== "login") return
    if (step === "phone") return this.sendCode()
    if (step === "code") return this.submitCode()
    return this.submitPassword()
  }

  private fail(e: unknown): void {
    this.setLogin({ activity: null, error: loginErrorOf(e) })
  }

  private reject(key: ErrorKey): void {
    this.setLogin({ activity: null, error: { key } })
  }

  private async sendCode(): Promise<void> {
    const digits = this.state.login.draft
    if (digits.length < PHONE_MIN) return this.reject("phoneTooShort")
    const phone = "+" + digits
    this.setLogin({ activity: "sending", error: null })
    try {
      const client = await this.ensureConnected()
      const res = await this.gateway.requestCode(client, phone)
      if (res.kind === "loggedIn") return this.finishLogin(res.username)
      this.setLogin({
        step: "code",
        draft: "",
        phone,
        codeHash: res.code.phoneCodeHash,
        delivery: res.code.delivery,
        codeLength: res.code.codeLength,
        passwordHint: null,
        activity: null,
      })
    } catch (e) {
      this.fail(e)
    }
  }

  async resendCode(): Promise<void> {
    const { step, activity, phone } = this.state.login
    if (activity || step !== "code") return
    this.setLogin({ activity: "sending", error: null })
    try {
      const client = await this.ensureConnected()
      const res = await this.gateway.requestCode(client, phone)
      if (res.kind === "loggedIn") return this.finishLogin(res.username)
      this.setLogin({
        draft: "",
        codeHash: res.code.phoneCodeHash,
        delivery: res.code.delivery,
        codeLength: res.code.codeLength,
        activity: null,
      })
    } catch (e) {
      this.fail(e)
    }
  }

  changePhone(): void {
    const { activity, phone } = this.state.login
    if (activity) return
    this.setLogin({ ...freshLogin(), draft: phone.replace(/^\+/, "") })
  }

  private async submitCode(): Promise<void> {
    const { draft, phone, codeHash } = this.state.login
    if (draft.length < 4) return this.reject("codeMissing")
    this.setLogin({ activity: "verifying", error: null })
    try {
      const client = await this.ensureConnected()
      const user = await this.gateway.verifyCode(client, phone, codeHash, draft)
      await this.finishLogin(user.username)
    } catch (e) {
      if (!isPasswordNeeded(e)) return this.fail(e)
      let hint: string | null = null
      try {
        hint = await this.gateway.passwordHint(this.#client)
      } catch {}
      this.setLogin({ step: "password", draft: "", passwordHint: hint, activity: null })
    }
  }

  private async submitPassword(): Promise<void> {
    const { draft } = this.state.login
    if (!draft) return this.reject("passwordMissing")
    this.setLogin({ activity: "verifying", error: null })
    try {
      const client = await this.ensureConnected()
      const user = await this.gateway.verifyPassword(client, draft)
      await this.finishLogin(user.username)
    } catch (e) {
      this.fail(e)
    }
  }

  async logOut(): Promise<void> {
    const client = this.state.connection === "connected" ? this.#client : null
    this.generation++
    this.#client = null
    this.#clientPromise = null
    this.#connecting = null
    this.#titles.clear()
    this.#posts.clear()
    this.#destinationChoices = null
    this.gateway.setDestination(null)
    await this.gateway.logOut(client)
    this.set({
      mode: "login",
      username: null,
      destination: null,
      connection: "connecting",
      login: freshLogin(),
      main: freshMain(),
    })
    void this.start()
  }

  private async finishLogin(username: string | null): Promise<void> {
    await this.gateway.persistSession(this.#client, username)
    this.set({ mode: "main", username, connection: "connected", login: freshLogin(), main: freshMain() })
  }
}
