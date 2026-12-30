// Orchestration: the ordered gates of the install flow, a log bus, and the one place the UI
// talks to. Steps carry translation KEYS, never literals, and the translate function is
// injected — so this module has no opinion about language and stays testable on its own.
//
// A step with no `run` is not a failure: it reports `blocked` with a reason, so a gate that
// is not wired up yet never looks like it succeeded.
import { Script, fetch } from "scripting"
import type { TranslationKey } from "./i18n"
import {
  AnisetteNotProvisionedError, AnisetteServer, AppleHttpError, AppleRefusals, GSA_CLIENT_INFO, GSA_USER_AGENT,
  GrandSlam, GrandSlamError, PortalClient, PortalError, SIDECONF_FILE_NAME, MACHINE_NAME, anisetteCandidates, claimFits, clearSession,
  ensureSigningIdentity, fetchAnisetteServers, fetchUrlBag, isCredentialRejection, isSessionUsable,
  importsAccountConfigSilently, loadOrCreateSigningKey, loadSession, rememberedClaim, saveAnisettePick, saveClaim,
  saveSession, savedAnisettePick,
  selectIdentity, sideconfBytes, readMachineProfile, selectedMachine,
  localAnisetteIsRunning, startLocalAnisette, stopLocalAnisette, isLocalAnisette,
  activeAccount, dropAccount, forgetTeam, loadAccounts, loadAppIdQuota, loadIneligibleCapabilities, loadTeam,
  rememberAccount, saveAppIdQuota, saveIneligibleCapabilities, saveTeam,
  signInForDeveloperToken, verdictFor, outcomeOf, recordSignIn,
  AccountLockedError, CodeAttemptsExhaustedError, NoCodeError, SignInExpiredError, SmsNotSentError,
  type AnisetteClaim, type AnisetteIdentity, type AnisetteServerEntry, type AppGroup, type AppId, type AppIdListing, type AppIdQuota, type AppToken, type CodePrompt, type DeveloperCertificate,
  type MachineProfile, type ProvisioningUrls, type RsaJwk, type Team,
} from "./apple"
import {
  capabilitiesHeldBy, capabilitiesIn, capabilityName, remoteCapabilityEnabled,
} from "./entitlements"
import {
  fetchRenewedProfile, readableProfiles, refreshEach, removeSupersededProfiles, summarizeRefresh,
  type AccountKey, type RefreshSummary,
} from "./refresh"
import type { ExpiryReminders } from "./reminders"
import { MachOTooLargeError, signBundle, parseProvisioningProfile, supportsPlatform, entitlementsFor, isPersonalTeamProfile, buildPkcs12, keyFromJwk, type BundleSource, type ProvisioningProfile, type ParsedPkcs12 } from "./sign"
import {
  loadActiveSigner, loadCustomCertificateBundle, loadCustomCertificates, removeCustomCertificate,
  saveActiveSigner, saveImportedCertificate,
  type ActiveSigner, type CustomCertificateRecord, type ImportCustomCertificateResult,
} from "./custom-certs"
import {
  InstallTimeline, RateMeter, megabytes, transferProgress, type ForegroundTask, type StepProgress,
} from "./progress"
import {
  conflictingSignature, deviceAppFrom, deviceStateOf, installedRecords, isSignedElsewhere, forgetInstalled, loadRefreshScope,
  missingRecords, recordOfInstall, refreshableOnDevice, rememberInstalled, saveRefreshScope, splitApplicationIdentifier,
  updateCertificateStatus, updateDeviceStates, updateInstalledDates, updateRefreshFailure,
  type DeviceApp, type DeviceFacts, type DeviceProfile, type DeviceState,
  type InstalledRecord, type InstallFacts, type ListedCertificate, type RefreshScope,
} from "./apps"
import {
  InstallationProxy, InstallUnconfirmedError, MisagentClient, REMOTED_PORT, SERVICES, StreamInstallError, documentsPrefix,
  openDeviceLink, pairingTargetFor, preferencesPath, probeTcp, seedPairingFile, handoffRecord,
  type DeliveryStage, type DeviceLink, type InstallProgress, type PairingTarget, type SeedOutcome, type TcpProbe,
} from "./rsd"
import {
  TvInstalledStore, TvRecordStore, TvTunnelPortError, installAppOnTv, openTvLink, openTvProfileStore, openTvSession,
  preflightTvInstall, readTvFacts, tvRecordOfInstall, uninstallFromTv,
  type TvInstalledRecord, type TvRecord, type TvSession,
} from "./atv"
import {
  PairSetupHost, PINLESS_PIN, PairStore, SocketPeer,
  pairingFileToXml, parsePairingRecord, exportPairingRecord, publishPairableHost, seesOwnPairableHost,
  type PairingFile, type PairingExportFormat,
} from "./rpp"
import { builtInReflectionAvailable, effectiveConnection, loadConnectionSettings, saveConnectionSettings, type PairingMode } from "./connection"
import {
  clearLockdownRecord, directReachability, exportLockdownRecord, loadLockdownRecord, lockdownRecordXml, saveLockdownRecord,
  type DirectInterface, type DirectReachability, type LockdownExportFormat, type LockdownRecord,
} from "./direct"
import { awaitReflectorClient, reflectorStatus, startReflector, type ReflectorStatus } from "./reflector"
import { DdiError, ensureDeveloperImage, type DdiStage } from "./ddi"
import { EnableJITError, enableJIT, scriptForAppName, type EnableStep } from "./jit"
import { CERTIFICATE_KEY, certificatePushURL, isLiveContainer } from "./livecontainer"
import { extractIpaIcon, placeholderIcon } from "./icons"
import { RunCache } from "./run-cache"
import { deliverApp, prepareBundle, type DeliveryKind, type DeliveryRetry, type PreparedBundle } from "./install"
import {
  asDict, archivePath, holdBackground, isValidBundleIdentifier, parsePlist, readIpaManifest, readUnpackedManifest,
  removeUnpackedDirectory, str, unpackDirectory, yieldToRuntime,
  type AppPlatform, type BackgroundHold, type Bytes, type IpaManifest, type PlistDict,
} from "./util"
import {
  INSTALL_SOURCES, RELEASE_CHANNELS, channelName, displayName as buildDisplayName, fileSha256,
  getJson, releaseCatalog, repo as repoOf, repoGone, searchFor,
  type InstallSource, type ReleaseCatalog, type ReleaseChannel, type ReleaseVersion,
} from "./builds"

export type StepId = string
export type StepState = "pending" | "running" | "done" | "failed" | "blocked" | "skipped"

export type LogLevel = "info" | "ok" | "warn" | "error"

export interface LogLine {
  at: Date
  level: LogLevel
  text: string
}

export type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string

/**
 * Where the pairing code is shown to a person who is in Settings.
 *
 * The engine decides *when* and says nothing about *how*: pairing this device means typing a code
 * this app shows into a prompt in Settings, with the app behind it, so the code has to be drawn
 * somewhere visible from there — a Live Activity, here. Injected the way `t` is, so a test can watch
 * the sequence and a build without one still pairs (the log carries the code either way).
 *
 * The shape is the original app's `PairingCodeSurface`.
 */
export interface PairingCodeSurface {
  /**
   * Pairing has begun, with the app still in front — a card cannot be started later, so this is the
   * only moment one can be raised. Returns why none was, or null when it is up.
   */
  start(pin: string): Promise<PairingCardProblem | null> | PairingCardProblem | null
  /** The device dialled in, so the code is about to be asked for. */
  prompt(pin: string): Promise<void> | void
  /** Pairing ended, however it went. */
  finish(paired: boolean, device: string): Promise<void> | void
}

/** Why no card could be drawn, as a key so the step can log it in the reader's language. */
export interface PairingCardProblem {
  key: TranslationKey
  /** The system's own words, when there were any. */
  message?: string
}

export interface EngineContext {
  say: (key: TranslationKey, params?: Record<string, string | number>, level?: LogLevel) => void
  /** Raw device output, which no catalogue should pretend to phrase. Redacted, like everything else. */
  sayRaw: (text: string, level?: LogLevel) => void
  /** Resolves a catalogue key, for the bits that build their own text. */
  t: Translate
  /** Absolute path of the project directory, for modules that need to write files. */
  directory: string
  /** Null when nothing draws the code; the step then only logs it. */
  surface: PairingCodeSurface | null
  /** Which build to install, resolved from the picker. Absent means this project's one default. */
  build?: BuildChoice | { source: "import", ipa: DownloadedIpa | null } | { source: "source", target: SourceTarget }
  /** A manual request to pair again rather than reuse the saved record. */
  forcePairing?: boolean
  /** The Apple TV to target, by its pairing record's UDID. Absent means this iPhone. */
  tvUdid?: string
  customBundleId?: string
  requestMoreMemory?: boolean
  progress?: (update: StepProgress | null) => void
  cache?: RunCache
}

export interface SourceTarget {
  name: string
  version: string
  url: string
  sha256?: string
  iconURL?: string
  tint?: string
}

/** The build the picker settled on. */
export interface BuildChoice {
  source: InstallSource
  channel: ReleaseChannel
  /** The release picked under Advanced, when one was. */
  version?: ReleaseVersion
}

export interface StepDefinition {
  id: StepId
  titleKey: TranslationKey
  summaryKey: TranslationKey
  /** Shown as the reason when `run` is absent. */
  blockedKey?: TranslationKey
  /**
   * Runs the gate. Throw to fail. Absent while the module it depends on is still being
   * written — that is the `blocked` path, not an error.
   */
  run?: (ctx: EngineContext) => Promise<void>
}

export interface EngineOptions {
  t?: Translate
  /** Defaults to `Script.directory`. */
  directory?: string
  /** Defaults to none: the pairing step still works, it just logs the code. */
  surface?: PairingCodeSurface
  reminders?: ExpiryReminders
  openPortal?: (email: string) => Promise<Pick<PortalClient, "listAppIds"> | null>
}

export interface AppIdStatus {
  listing: AppIdListing | null
  loading: boolean
  failure: string | null
}

const NO_APP_ID_STATUS: AppIdStatus = { listing: null, loading: false, failure: null }

// MARK: - errors

/**
 * A failure whose message is a catalogue key rather than a literal. Steps throw this so the
 * engine can resolve the text in the active language instead of leaking a raw key.
 */
export class StepError extends Error {
  readonly key: TranslationKey
  readonly params?: Record<string, string | number>

  constructor(key: TranslationKey, params?: Record<string, string | number>) {
    super(key)
    this.name = "StepError"
    this.key = key
    this.params = params
  }
}

// MARK: - redaction

/**
 * Backstop only. The design keeps secrets out of the log in the first place — the Apple ID
 * password is never passed to `say`, never stored, and never put in an error message.
 */
export function redact(text: string): string {
  return text
    // JWTs and other long base64-ish blobs
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "<token>")
    // p12 / adi blobs
    .replace(/\bMII[A-Za-z0-9+/]{60,}={0,2}\b/g, "<blob>")
    // "password": "..." in any blob we might one day log
    .replace(/("(?:password|passwd|pwd)"\s*:\s*")[^"]*(")/gi, "$1<redacted>$2")
}

// MARK: - engine

const SOURCE_KEY = "install.source"
const CHANNEL_KEY = "install.channel"
const MORE_MEMORY_KEY = "install.moreMemory"
const CUSTOM_BUNDLE_KEY = "install.customBundleId"
const TV_TARGET_KEY = "atv.target"

/** How long a fetched release list is reused, as the Swift app does. */
const CATALOG_TTL_MS = 15 * 60 * 1000

function versionKey(source: InstallSource, channel: ReleaseChannel): string {
  return `install.version.${source}.${channel}`
}

/** Every release a catalogue holds, the two latest ones included. */
function catalogVersions(catalog: ReleaseCatalog): ReleaseVersion[] {
  return [
    ...(catalog.latest.stable === undefined ? [] : [catalog.latest.stable]),
    ...catalog.others.stable,
    ...(catalog.latest.nightly === undefined ? [] : [catalog.latest.nightly]),
    ...catalog.others.nightly,
  ]
}

/** Used when no translator is injected: the key itself, which is what tests assert on. */
const passthrough: Translate = key => key

export type RefreshState = "pending" | "working" | "done" | "failed"

/** One app in a refresh run, and how it went. */
export interface RefreshJob {
  /** Null for this iPhone; the Apple TV udid otherwise. */
  device: string | null
  /** The record's identifier, which is also the app's bundle id on the device. */
  bundleId: string
  name: string
  state: RefreshState
  /** Why it failed, in the reader's language. */
  reason: string
}

type RefreshDevice =
  | { kind: "iphone", records: InstalledRecord[] }
  | { kind: "appleTv", tv: TvRecord, records: TvInstalledRecord[] }

/** How a run is run. */
export interface RefreshOptions {
  /**
   * Leave the reflection alone: what a Shortcut needs, since nobody is in front of the app to
   * answer for a VPN, and a run that starts one behind a shortcut is a surprise. The address has to
   * be live already, and a run without one fails with a message saying so.
   */
  background?: boolean
}

interface RefreshAccount {
  client: PortalClient
  appIds: AppId[]
  certificates: ListedCertificate[]
}

/** What one look at the device said about the records. */
export interface DeviceCheckSummary {
  ok: boolean
  /** How many records were asked about. */
  total: number
  /** How many are still the app this app installed. */
  ours: number
  /** How many are not on the device at all. */
  missing: number
  /** How many carry another team's signature. */
  foreign: number
  /** How many are ours but are running under a different profile than the record says. */
  stale: number
  /** Why the check did not happen; null when it did. */
  message: string | null
}

/** The stage an enabling run stopped at, named in the log line that reports it. */
const JIT_STAGE: Record<EnableStep, TranslationKey> = {
  launch: "apps.jitStage.launch",
  attach: "apps.jitStage.attach",
  regions: "apps.jitStage.regions",
  detach: "apps.jitStage.detach",
}

/** The same, for getting the developer image onto the device first. */
const DDI_STAGE: Record<DdiStage, TranslationKey> = {
  check: "apps.ddi.check",
  download: "apps.ddi.download",
  identify: "apps.ddi.identify",
  nonce: "apps.ddi.nonce",
  ticket: "apps.ddi.ticket",
  install: "apps.ddi.install",
  verify: "apps.ddi.verify",
}

/** The moments of a hand-over, named in the log line that reports how long each took. */
const DELIVERY_KIND: Record<DeliveryKind, TranslationKey> = {
  archive: "install.delivery.asArchive",
  folder: "install.delivery.asFolder",
  stream: "install.delivery.asStream",
}

const DELIVERY_RETRY: Record<DeliveryRetry, TranslationKey> = {
  archive: "install.delivery.retryArchive",
  folder: "install.delivery.retryFolder",
  unpacked: "install.delivery.retryUnpacked",
}

const DELIVERY_STAGE: Record<DeliveryStage, TranslationKey> = {
  uploaded: "install.delivery.uploaded",
  released: "install.delivery.released",
  installRequested: "install.delivery.installRequested",
  installStarted: "install.delivery.installStarted",
}

export class Engine {
  private readonly allSteps: StepDefinition[]
  private readonly t: Translate
  readonly directory: string
  private readonly surface: PairingCodeSurface | null
  private readonly reminders: ExpiryReminders | null
  private readonly openPortal: NonNullable<EngineOptions["openPortal"]>
  private readonly appIdStatuses = new Map<string, AppIdStatus>()
  private readonly appIdRequests = new Map<string, Promise<void>>()
  private readonly state = new Map<StepId, StepState>()
  private readonly details = new Map<StepId, string>()
  /** The catalogue key a step failed with, for the pages that answer to one particular failure. */
  private readonly failureKeys = new Map<StepId, TranslationKey>()
  private readonly lines: LogLine[] = []
  private readonly progress = new Map<StepId, StepProgress>()
  private lastProgressNotice = 0
  private readonly listeners = new Set<() => void>()
  private readonly progressListeners = new Set<() => void>()
  /** A sign-in started from Settings, which is not a gate; see `useAccount`. */
  private accountSignIn = false

  // What to install. Read from `Storage` on first use rather than here: this module is imported
  // before `Script.requestAccess` has settled, and until it has, `Storage` hands out an empty store.
  private tvTargetLoaded = false
  private tvTarget: string | null = null
  private selectionLoaded = false
  private source: InstallSource | "import" = "sideStore"
  private importedIpa: DownloadedIpa | null = null
  private target: SourceTarget | null = null
  private channel: ReleaseChannel = "stable"
  private loadingCatalog: InstallSource | null = null
  private readonly picked = new Map<string, string>()
  private readonly catalogs = new Map<InstallSource, ReleaseCatalog>()
  private readonly catalogFailures = new Map<InstallSource, string>()

  constructor(steps: StepDefinition[], options: EngineOptions = {}) {
    this.allSteps = steps
    this.t = options.t ?? passthrough
    this.directory = options.directory ?? Script.directory
    this.surface = options.surface ?? null
    this.reminders = options.reminders ?? null
    this.openPortal = options.openPortal ?? (async email => {
      const bag = await fetchUrlBag(GSA_CLIENT_INFO, GSA_USER_AGENT)
      return openSavedSession(email, this.sayFor, bag, provisioningFrom(bag))
    })
    for (const step of steps) this.state.set(step.id, "pending")
  }

  get steps(): StepDefinition[] {
    if (this.tvTargetUdid === null) return this.allSteps
    return this.allSteps.filter(step => step.id !== "reflection" && step.id !== "pair")
  }

  // MARK: observation

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify() {
    for (const listener of this.listeners) listener()
  }

  subscribeProgress(listener: () => void): () => void {
    this.progressListeners.add(listener)
    return () => {
      this.progressListeners.delete(listener)
    }
  }

  private notifyProgress() {
    for (const listener of this.progressListeners) listener()
  }

  stateOf(id: StepId): StepState {
    return this.state.get(id) ?? "pending"
  }

  detailOf(id: StepId): string {
    return this.details.get(id) ?? ""
  }

  progressOf(id: StepId): StepProgress | null {
    return this.progress.get(id) ?? null
  }

  titleOf(step: StepDefinition): string {
    if (step.id === "install") return this.t(step.titleKey, { name: this.installTargetName() })
    return this.t(step.titleKey)
  }

  /** What the install step's title names, before its IPA has been unpacked. */
  private installTargetName(): string {
    if (this.target !== null) return this.target.name
    if (this.source === "import") return this.importedName ?? this.t("install.import")
    return this.source === "sideStore" ? "SideStore" : "LiveContainer"
  }

  /** Newest first — that is how the console reads. */
  get log(): LogLine[] {
    return this.lines.slice().reverse()
  }

  /** The first gate that still needs work, or null when they are all settled. */
  get currentStep(): StepDefinition | null {
    for (const step of this.steps) {
      const s = this.stateOf(step.id)
      if (s === "pending" || s === "running" || s === "failed") return step
    }
    return null
  }

  get doneCount(): number {
    let n = 0
    for (const step of this.steps) if (this.stateOf(step.id) === "done") n++
    return n
  }

  get isRunning(): boolean {
    return this.steps.some(s => this.stateOf(s.id) === "running")
  }

  get inRun(): boolean {
    return this.batch > 0 || this.isRunning
  }

  // MARK: what to install

  private loadSelection() {
    if (this.selectionLoaded) return
    this.selectionLoaded = true
    const source = Storage.get<string>(SOURCE_KEY)
    if (source === "import" || INSTALL_SOURCES.includes(source as InstallSource)) {
      this.source = source as InstallSource | "import"
    }
    const channel = Storage.get<string>(CHANNEL_KEY)
    if (channel === "stable" || channel === "nightly") this.channel = channel
    for (const saved of INSTALL_SOURCES) {
      for (const track of RELEASE_CHANNELS) {
        const tag = Storage.get<string>(versionKey(saved, track))
        if (typeof tag === "string" && tag.length > 0) this.picked.set(`${saved}|${track}`, tag)
      }
    }
  }

  get installSource(): InstallSource | "import" {
    this.loadSelection()
    return this.source
  }

  get sourceTarget(): SourceTarget | null {
    return this.target
  }

  setSourceTarget(target: SourceTarget | null) {
    if (this.target === target) return
    this.target = target
    if (this.stateOf("install") !== "pending") this.reset("install")
    this.notify()
  }

  setInstallSource(source: InstallSource | "import") {
    this.loadSelection()
    if (this.target !== null) {
      this.target = null
      if (this.source === source) {
        if (this.stateOf("install") !== "pending") this.reset("install")
        this.notify()
        return
      }
    }
    if (this.source === source) return
    this.source = source
    Storage.set(SOURCE_KEY, source)
    if (this.stateOf("install") !== "pending") this.reset("install")
    this.notify()
  }

  get importedFileName(): string | null {
    return this.source === "import" ? this.importedName : null
  }

  get importedIcon(): string | null {
    return this.source === "import" ? this.importedIconPath : null
  }

  setImportedIpa(ipa: DownloadedIpa, name: string, iconPath: string | null = null) {
    const previous = this.importedIpa?.path
    this.importedIpa = ipa
    this.importedName = name
    this.importedIconPath = iconPath
    if (this.stateOf("install") !== "pending") this.reset("install")
    this.notify()
    if (previous !== undefined && previous !== ipa.path) FileManager.removeSync(previous)
  }

  get hasImportedIpa(): boolean {
    return this.importedIpa !== null
  }

  private discardImportedIpa(): void {
    const path: string | undefined = this.importedIpa?.path
    this.importedIpa = null
    if (path === undefined) return
    try {
      if (FileManager.existsSync(path)) FileManager.removeSync(path)
    } catch (error) {
      this.sayRaw(error instanceof Error ? error.message : String(error), "warn")
    }
  }

  private importedName: string | null = null
  private importedIconPath: string | null = null

  get releaseChannel(): ReleaseChannel {
    this.loadSelection()
    return this.channel
  }

  get requestMoreMemory(): boolean {
    return Storage.get<boolean>(MORE_MEMORY_KEY) === true
  }

  setRequestMoreMemory(on: boolean) {
    if (this.requestMoreMemory === on) return
    Storage.set(MORE_MEMORY_KEY, on)
    this.notify()
  }

  get customBundleId(): string | null {
    const saved = Storage.get<string>(CUSTOM_BUNDLE_KEY)
    return typeof saved === "string" ? saved : null
  }

  setCustomBundleId(value: string | null) {
    const next = value === null ? null : value.trim()
    if (this.customBundleId === next) return
    if (next === null) Storage.remove(CUSTOM_BUNDLE_KEY)
    else Storage.set(CUSTOM_BUNDLE_KEY, next)
    this.notify()
  }

  setReleaseChannel(channel: ReleaseChannel) {
    this.loadSelection()
    if (this.channel === channel) return
    this.channel = channel
    Storage.set(CHANNEL_KEY, channel)
    if (this.stateOf("install") !== "pending") this.reset("install")
    this.notify()
  }

  get tvTargetUdid(): string | null {
    if (!this.tvTargetLoaded) {
      this.tvTargetLoaded = true
      const saved = Storage.get<string>(TV_TARGET_KEY)
      this.tvTarget = typeof saved === "string" && saved.length > 0 ? saved : null
    }
    return this.tvTarget
  }

  setTvTargetUdid(udid: string | null) {
    if (this.tvTargetUdid === udid) return
    if (this.inRun) {
      this.say("log.busy", undefined, "warn")
      return
    }
    this.tvTarget = udid
    Storage.set(TV_TARGET_KEY, udid ?? "")
    if (this.stateOf("install") !== "pending") this.reset("install")
    this.notify()
  }

  /** The release picked under Advanced for this build and channel, or undefined for "Latest". */
  get pickedTag(): string | undefined {
    this.loadSelection()
    return this.source === "import" ? undefined : this.picked.get(`${this.source}|${this.channel}`)
  }

  pickedTagFor(source: InstallSource): string | undefined {
    this.loadSelection()
    return this.picked.get(`${source}|${this.channel}`)
  }

  setPickedTag(tag: string | undefined) {
    this.loadSelection()
    if (this.source === "import") return
    const key = `${this.source}|${this.channel}`
    if (tag === undefined) this.picked.delete(key)
    else this.picked.set(key, tag)
    Storage.set(versionKey(this.source, this.channel), tag ?? "")
    if (this.stateOf("install") !== "pending") this.reset("install")
    this.notify()
  }

  /** The picked release itself, resolved against the loaded catalogue. */
  get selectedVersion(): ReleaseVersion | undefined {
    const tag = this.pickedTag
    if (tag === undefined) return undefined
    if (this.installSource === "import") return undefined
    const catalog = this.catalogOf(this.installSource)
    if (catalog === undefined) return undefined
    return catalogVersions(catalog).find(version => version.tag === tag)
  }

  catalogOf(source: InstallSource): ReleaseCatalog | undefined {
    return this.catalogs.get(source)
  }

  catalogErrorOf(source: InstallSource): string | undefined {
    return this.catalogFailures.get(source)
  }

  get catalogLoading(): InstallSource | null {
    return this.loadingCatalog
  }

  /** Lists a build's releases for the version picker, reusing a list fetched in the last 15 minutes. */
  async loadCatalog(source: InstallSource, force = false): Promise<void> {
    if (this.loadingCatalog === source) return
    const cached = this.catalogs.get(source)
    if (!force && cached !== undefined && Date.now() - cached.fetched < CATALOG_TTL_MS) return
    this.loadingCatalog = source
    this.catalogFailures.delete(source)
    this.notify()
    try {
      const catalog = await releaseCatalog(source, getJson, Date.now())
      this.catalogs.set(source, catalog)
      this.say("build.listed", {
        name: buildDisplayName(source),
        stable: catalog.others.stable.length,
        nightly: catalog.others.nightly.length,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.catalogFailures.set(source, message)
      this.say("build.listFailed", { name: buildDisplayName(source), message }, "warn")
    } finally {
      if (this.loadingCatalog === source) this.loadingCatalog = null
      this.notify()
    }
  }

  // MARK: what Settings shows

  /** The Apple ID this device signs in as, or null when none was saved. */
  get savedAccount(): string | null {
    return activeAccount()
  }

  /** The Apple IDs this device has signed in as, the one in use first. */
  get savedAccounts(): string[] {
    return loadAccounts()
  }

  /** Imported `.p12` + `.mobileprovision` custom certificates. */
  get customCertificates(): CustomCertificateRecord[] {
    return loadCustomCertificates()
  }

  /** The currently active signing identity: either an Apple ID or a custom certificate. */
  get activeSigner(): ActiveSigner | null {
    return resolveActiveSigner()
  }

  /** The active custom certificate record, or null when signing with an Apple ID. */
  get activeCustomCertificate(): CustomCertificateRecord | null {
    return activeCustomCert()
  }

  /** Switches signing to a saved custom certificate. */
  useCustomCertificate(serial: string): boolean {
    if (this.isRunning || this.accountSignIn) {
      this.say("log.busy", undefined, "warn")
      return false
    }
    const found = loadCustomCertificates().find(cert => cert.serial === serial)
    if (found === undefined) return false
    saveActiveSigner({ kind: "customCert", serial: found.serial })
    this.reset("signin")
    this.reset("identity")
    this.reset("install")
    this.say("settings.customCert.selected", { name: found.name }, "ok")
    this.notify()
    return true
  }

  /** Saves a verified `.p12` + `.mobileprovision` pair and selects it as the active signer. */
  saveCustomCertificate(parsed: ParsedPkcs12, profileBytes: Bytes): ImportCustomCertificateResult {
    const deviceUdid = this.pairedDevice?.udid ?? null
    const result = saveImportedCertificate({ parsed, profileBytes, deviceUdid })
    saveActiveSigner({ kind: "customCert", serial: result.record.serial })
    this.reset("signin")
    this.reset("identity")
    this.reset("install")
    this.say("settings.customCert.imported", { name: result.record.name }, "ok")
    this.notify()
    return result
  }

  /** Deletes an imported custom certificate (Keychain private key + files + index). */
  deleteCustomCertificate(serial: string): void {
    if (this.isRunning || this.accountSignIn) {
      this.say("log.busy", undefined, "warn")
      return
    }
    const wasActive = this.activeCustomCertificate?.serial === serial
    removeCustomCertificate(serial)
    if (wasActive) {
      const email = this.savedAccount
      if (email !== null) saveActiveSigner({ kind: "appleId", email })
      this.reset("signin")
      this.reset("identity")
      this.reset("install")
    }
    this.say("settings.customCert.removed")
    this.notify()
  }

  /** Whether a sign-in started from Settings is running; the gates have their own `isRunning`. */
  get accountBusy(): boolean {
    return this.accountSignIn
  }

  /**
   * Signs in as `email` — one of the saved Apple IDs, or one being added — and makes it the
   * account this device uses.
   *
   * Not a gate, so a sign-in that fails here leaves the store exactly as it was: this device is
   * never left pointing at an Apple ID that never worked. On success the gates after sign-in are
   * reset, because what they hold (the team, the signed app) is the previous account's.
   */
  async useAccount(email: string): Promise<boolean> {
    if (this.isRunning || this.accountSignIn) {
      this.say("log.busy", undefined, "warn")
      return false
    }
    const address = email.trim()
    if (address === "") return false

    const wasCustom = this.activeCustomCertificate !== null
    const previous = this.savedAccount
    const changed = wasCustom || previous === null || previous.toLowerCase() !== address.toLowerCase()
    this.accountSignIn = true
    this.notify()
    try {
      await signInAs(this.context(), address)
    } catch (error) {
      this.say("settings.account.failed", { email: address, message: this.describe(error) }, "error")
      return false
    } finally {
      this.accountSignIn = false
      this.notify()
    }

    saveActiveSigner({ kind: "appleId", email: address })
    this.say("settings.account.signedIn", { email: address }, "ok")
    if (changed) {
      this.reset("signin")
      this.reset("identity")
      this.reset("install")
    }
    return true
  }

  /** Asks for an Apple ID, then signs in as it. See `useAccount`. */
  async addAccount(): Promise<void> {
    if (this.isRunning || this.accountSignIn) {
      this.say("log.busy", undefined, "warn")
      return
    }
    const typed = await ask(this.context(), "settings.account.add", "", false)
    const email = (typed ?? "").trim()
    if (email === "") return
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) {
      this.say("settings.account.add.invalid", { email }, "warn")
      return
    }
    await this.useAccount(email)
  }

  /**
   * Forgets the Apple ID in use: its session, the team chosen for it, and its place in the list.
   * Another saved account becomes the one in use. The signing key stays — it is what the account's
   * certificate was issued for, and dropping it would waste one of the two slots a free Apple ID
   * has.
   */
  forgetAccount() {
    const email = this.savedAccount
    if (email === null) return
    // The team goes first: which account is in use is half of where it is kept.
    forgetTeam(email)
    dropAccount(email)
    const nextEmail = activeAccount()
    const active = loadActiveSigner()
    if (active?.kind === "appleId" && active.email.toLowerCase() === email.toLowerCase()) {
      saveActiveSigner(nextEmail !== null ? { kind: "appleId", email: nextEmail } : null)
    }
    this.reset("signin")
    this.reset("identity")
    this.reset("install")
    this.say("settings.account.forgot")
    this.notify()
  }

  // MARK: the Apps page
  //
  // The list is this app's own records of what it installed, so opening the page reads nothing from
  // the device and works with no link up; a refresh only replaces the profile behind one App ID.
  // A Shortcut drives the same two methods with no page open.

  private jobs: RefreshJob[] = []
  private refreshing = false
  private refreshStop = false
  private checkingDevice = false

  /** What this app has put on the device. */
  get installedApps(): InstalledRecord[] {
    return installedRecords()
  }

  /**
   * Drops one entry from that list, for an app that is no longer on the device.
   *
   * The record is this app's own note, so this touches nothing on the device.
   */
  forgetInstalledApp(identifier: string): void {
    const record = this.installedApps.find(candidate => candidate.identifier === identifier)
    if (record === undefined) return
    forgetInstalled(identifier)
    this.jobs = this.jobs.filter(job => job.device !== null || job.bundleId !== identifier)
    this.say("apps.removed", { name: record.name }, "ok")
    this.notify()
    void this.syncReminders()
  }

  /** Uninstalls one recorded app from an Apple TV and drops its record. */
  async uninstallTvApp(tvUdid: string, identifier: string): Promise<void> {
    const store = new TvInstalledStore()
    const record = store.list(tvUdid).find(candidate => candidate.identifier === identifier)
    if (record === undefined) return
    const tv = new TvRecordStore().get(tvUdid)
    if (tv === null) throw new StepError("install.tvNotPaired", { udid: tvUdid })
    const session = await openTvFor(tv, this.context())
    try {
      await uninstallFromTv(session, identifier)
    } finally {
      await session.close().catch(() => {})
    }
    store.forget(tvUdid, identifier)
    this.jobs = this.jobs.filter(job => !(job.device === tvUdid && job.bundleId === identifier))
    this.say("apps.removed", { name: record.name }, "ok")
    this.notify()
    await this.syncReminders()
  }

  private forgetMissing(apps: DeviceApp[]): void {
    const gone = missingRecords(this.installedApps, apps)
    for (const record of gone) {
      forgetInstalled(record.identifier)
      this.say("apps.forgotten", { name: record.name })
    }
    const identifiers = new Set(gone.map(record => record.identifier))
    this.jobs = this.jobs.filter(job => job.device !== null || !identifiers.has(job.bundleId))
    if (gone.length > 0) this.notify()
  }

  // MARK: JIT

  private jitTarget: string | null = null
  private readonly jitFailures = new Map<string, string>()

  /** The app whose JIT is being enabled right now, if any. */
  get enablingJIT(): string | null {
    return this.jitTarget
  }

  /** Why enabling JIT last failed for that app, until it is tried again. */
  jitFailureOf(identifier: string): string {
    return this.jitFailures.get(identifier) ?? ""
  }

  /**
   * Attaches a debugger to an app and answers its requests for executable regions.
   *
   * The app is launched stopped, so an app the device refuses to start is the first thing that can
   * fail — before anything is attached or prepared.
   */
  async enableJIT(identifier: string): Promise<void> {
    const record = this.installedApps.find(candidate => candidate.identifier === identifier)
    if (record === undefined || this.jitTarget !== null) return

    this.jitTarget = identifier
    this.jitFailures.delete(identifier)
    this.notify()
    this.say("apps.jitBegin", { name: record.name })

    // Launching the app puts this one in the background, and a background script stops running:
    // the debugger's wait would only resume once the person came back, by which time the app has
    // given up. The request is made while this app is still in front.
    const { release } = await holdBackground()

    let device: DeviceLink | null = null
    try {
      const plan = await deviceLinkPlan(this.context())
      const openLink = () => deviceLinkForPlan(plan, message => this.sayRaw(message))
      device = await openLink()

      const image = await ensureDeveloperImage(device, {
        onProgress: (stage, detail) => {
          if (stage === "download" && detail !== undefined) this.say("apps.ddiDownload", { detail })
          else if (detail !== undefined) this.say("apps.ddiDetail", { stage: this.t(DDI_STAGE[stage]), detail })
          else this.say(DDI_STAGE[stage])
        },
      })
      if (image.installed) this.say("apps.ddiInstalled", { version: image.version }, "ok")
      else this.say("apps.ddiReady", { version: image.version }, "ok")

      // The service table was read before the image was there, so it names none of its services.
      if (image.installed) {
        await device.close()
        device = await openLink()
      }

      const result = await enableJIT(device, {
        bundleIdentifier: identifier,
        // Which dialect this app speaks; the table is StikDebug's AutoScriptAssignments.
        script: scriptForAppName(record.name),
        // StikDebug waits forever (its own socket, no read deadline). Our tunnel refuses a read that
        // has been blocked for 120 s, so a wait is bounded just under that and a dropped connection
        // is replaced instead of ending the session — see `nextStop`.
        windowMs: 110_000,
        onStep: (step, detail) => {
          if (step === "launch") this.say("apps.jitLaunched", { pid: detail ?? "" })
          if (step === "attach") this.say("apps.jitAttached")
          if (step === "regions") this.say("apps.jitRegions", { count: Number(detail ?? "0") })
        },
        onTrace: line => this.sayRaw(line),
      })
      if (result.regions > 0) {
        this.say("apps.jitDone", { name: record.name, count: result.regions }, "ok")
      } else {
        // Nothing was prepared: the app never asked. On a device without TXM the attach alone is
        // all it needed; on one with it, this app is not JIT-capable (or did not get that far).
        const message = this.t("apps.jitNoRequest", { name: record.name })
        this.jitFailures.set(identifier, message)
        this.say("apps.jitNoRequest", { name: record.name }, "warn")
      }
    } catch (error) {
      const stage = error instanceof EnableJITError
        ? `${this.t(JIT_STAGE[error.stage])}: `
        : error instanceof DdiError ? `${this.t(DDI_STAGE[error.stage])}: ` : ""
      const message = `${stage}${this.describe(error)}`
      this.jitFailures.set(identifier, message)
      // The daemon names the mount point when something else already holds it.
      if (message.includes("mkdir custom mount path")) this.say("apps.ddiMountConflict", { message }, "error")
      else this.say("apps.jitFailed", { name: record.name, message }, "error")
    } finally {
      if (device !== null) await device.close()
      await release()
      this.jitTarget = null
      this.notify()
    }
  }

  /** The refresh scope: "currentAccount" or "allAccounts". */
  get refreshScope(): RefreshScope {
    return loadRefreshScope()
  }

  setRefreshScope(scope: RefreshScope): void {
    saveRefreshScope(scope)
    this.notify()
  }

  /**
   * The records this device can renew: based on the configured refresh scope.
   * If scope is "allAccounts", includes apps signed by any saved account with a known team.
   * Otherwise, only the currently active account.
   */
  get refreshableApps(): InstalledRecord[] {
    // A record the device check found gone, or signed by another team, has no app for a new profile
    // to apply to: asking Apple for one would spend a request and change nothing.
    const present = this.installedApps.filter(record =>
      record.signerKind !== "customCert" && refreshableOnDevice(record.deviceState))
    return present.filter(record => this.refreshableAccount(record))
  }

  /** The recorded Apple TV apps this account can renew. */
  get installedTvApps(): TvInstalledRecord[] {
    return new TvInstalledStore().list()
  }

  refreshableTvApps(tvUdid?: string): TvInstalledRecord[] {
    return this.installedTvApps.filter(record =>
      record.signerKind !== "customCert"
      && refreshableOnDevice(record.deviceState)
      && (tvUdid === undefined || record.tvUdid === tvUdid)
      && this.refreshableAccount(record))
  }

  private refreshableAccount(record: InstalledRecord): boolean {
    const scope = this.refreshScope
    if (scope === "allAccounts") {
      const saved = this.savedAccounts.map(a => a.toLowerCase())
      const acc = record.account.trim().toLowerCase()
      const team = record.teamId.trim()
      if (acc.length > 0 && saved.includes(acc)) return loadTeam(record.account) !== ""
      return this.savedAccounts.some(account => loadTeam(account) === team)
    }
    const teamId = loadTeam(this.savedAccount ?? "")
    return teamId !== "" && record.teamId === teamId
  }

  get isRefreshing(): boolean {
    return this.refreshing
  }

  get isCheckingDevice(): boolean {
    return this.checkingDevice
  }

  /** The cached App ID quota for the currently active Apple ID. */
  get appIdQuota(): AppIdQuota | null {
    const email = this.savedAccount
    if (email === null) return null
    return loadAppIdQuota(email)
  }

  get appIdStatus(): AppIdStatus {
    const email = this.savedAccount
    if (email === null) return NO_APP_ID_STATUS
    return this.appIdStatuses.get(email.toLowerCase()) ?? NO_APP_ID_STATUS
  }

  refreshAppIds(): Promise<void> {
    const email = this.savedAccount
    if (email === null) return Promise.resolve()
    const key = email.toLowerCase()
    const running = this.appIdRequests.get(key)
    if (running !== undefined) return running
    const request = this.queryAppIds(email, key).finally(() => { this.appIdRequests.delete(key) })
    this.appIdRequests.set(key, request)
    return request
  }

  private async queryAppIds(email: string, key: string): Promise<void> {
    const previous = this.appIdStatuses.get(key)?.listing ?? null
    this.appIdStatuses.set(key, { listing: previous, loading: true, failure: null })
    this.notify()
    try {
      const teamId = loadTeam(email)
      if (teamId === "") throw new StepError("install.noTeam")
      const client = await this.openPortal(email)
      if (client === null) throw new StepError("identity.noSession", { email })
      const listing = await client.listAppIds(teamId)
      saveAppIdQuota(email, {
        used: listing.appIds.length,
        total: listing.maxQuantity ?? 10,
        updatedAt: new Date().toISOString(),
      })
      this.appIdStatuses.set(key, { listing, loading: false, failure: null })
    } catch (error) {
      this.appIdStatuses.set(key, { listing: previous, loading: false, failure: this.describe(error) })
    }
    this.notify()
  }

  /** The number of apps installed under the active account (or all apps if none is active). */
  get activeAccountAppsCount(): number {
    const email = this.savedAccount
    if (email === null) return this.installedApps.length
    const teamId = loadTeam(email)
    const apps = this.installedApps.filter(record =>
      (record.account.length > 0 && record.account.toLowerCase() === email.toLowerCase()) ||
      (teamId !== "" && record.teamId === teamId),
    )
    return apps.length
  }

  /** The shortest remaining days among installed apps for the active account. */
  get minDaysLeft(): number | null {
    const email = this.savedAccount
    const teamId = email ? loadTeam(email) : ""
    const apps = this.installedApps.filter(record =>
      !email ||
      (record.account.length > 0 && record.account.toLowerCase() === email.toLowerCase()) ||
      (teamId !== "" && record.teamId === teamId),
    )
    if (apps.length === 0) return null
    let minDays: number | null = null
    for (const app of apps) {
      if (app.expiresAt === null) continue
      const expiry = new Date(app.expiresAt)
      if (Number.isNaN(expiry.getTime())) continue
      const diffDays = Math.ceil((expiry.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      if (minDays === null || diffDays < minDays) {
        minDays = diffDays
      }
    }
    return minDays
  }

  /** The run's per-app results, or the last run's until another starts. */
  get refreshJobs(): RefreshJob[] {
    return this.jobs
  }

  /**
   * Renews the profile of each app this account signed, one app at a time.
   *
   * `bundleIds` narrows the run to those apps. Stopping takes effect between apps: a profile install
   * is one request and is not interrupted. The summary is for a caller that cannot read the page — a
   * Shortcut runs it with `options.background`.
   */
  async refreshApps(bundleIds?: string[], options: RefreshOptions = {}): Promise<RefreshSummary> {
    if (this.refreshing || this.isRunning) return this.refreshRefusal("log.busy")
    const targets = this.pickApps(this.refreshableApps, bundleIds)
    if (targets.length === 0) return this.refreshNothing()
    return this.runRefresh([{ kind: "iphone", records: targets }], options)
  }

  /** Renews the recorded apps on Apple TV: one TV when named, every paired TV otherwise. */
  async refreshTvApps(tvUdid?: string, bundleIds?: string[]): Promise<RefreshSummary> {
    if (this.refreshing || this.isRunning) return this.refreshRefusal("log.busy")
    if (tvUdid !== undefined && new TvRecordStore().get(tvUdid) === null) return this.refreshRefusal("install.tvNotPaired")
    const devices: RefreshDevice[] = []
    for (const tv of new TvRecordStore().list()) {
      if (tvUdid !== undefined && tv.udid !== tvUdid) continue
      const records = this.pickApps(this.refreshableTvApps(tv.udid), bundleIds)
      if (records.length > 0) devices.push({ kind: "appleTv", tv, records })
    }
    if (devices.length === 0) return this.refreshNothing()
    return this.runRefresh(devices, {})
  }

  /** Renews every refreshable app: this iPhone first, then each Apple TV in turn. */
  async refreshAll(bundleIds?: string[], options: RefreshOptions = {}): Promise<RefreshSummary> {
    if (this.refreshing || this.isRunning) return this.refreshRefusal("log.busy")
    const devices: RefreshDevice[] = []
    const phone = this.pickApps(this.refreshableApps, bundleIds)
    if (phone.length > 0) devices.push({ kind: "iphone", records: phone })
    for (const tv of new TvRecordStore().list()) {
      const records = this.pickApps(this.refreshableTvApps(tv.udid), bundleIds)
      if (records.length > 0) devices.push({ kind: "appleTv", tv, records })
    }
    if (devices.length === 0) return this.refreshNothing()
    return this.runRefresh(devices, options)
  }

  private pickApps<T extends InstalledRecord>(records: T[], bundleIds?: string[]): T[] {
    return bundleIds === undefined ? records : records.filter(record => bundleIds.includes(record.identifier))
  }

  private refreshRefusal(key: TranslationKey): RefreshSummary {
    this.say(key, undefined, "warn")
    return summarizeRefresh([], this.t(key))
  }

  private refreshNothing(): RefreshSummary {
    const email = this.savedAccount ?? ""
    return this.refreshRefusal(email === "" || loadTeam(email) === "" ? "apps.refreshNoTeam" : "apps.nothingToRefresh")
  }

  private async runRefresh(devices: RefreshDevice[], options: RefreshOptions): Promise<RefreshSummary> {
    this.refreshing = true
    this.refreshStop = false
    this.jobs = devices.flatMap(device => device.records.map(({ identifier, name }) => ({
      device: device.kind === "iphone" ? null : device.tv.udid,
      bundleId: identifier,
      name,
      state: "pending" as const,
      reason: "",
    })))
    this.notify()
    this.say("apps.refreshBegin", { count: this.jobs.length })

    let aborted: string | null = null
    try {
      const bag = await fetchUrlBag(GSA_CLIENT_INFO, GSA_USER_AGENT)
      for (const device of devices) {
        if (this.refreshStop) break
        if (device.kind === "iphone") await this.refreshPhoneDevice(device.records, bag, options)
        else await this.refreshTvDevice(device.tv, bag, device.records)
      }
    } catch (error) {
      aborted = this.describe(error)
      for (const job of this.jobs.filter(job => job.state === "pending")) this.failJob(job.device, job.bundleId, aborted)
      this.say("apps.refreshAborted", { message: aborted }, "error")
    } finally {
      this.refreshing = false
      this.notify()
      setTimeout(() => {
        if (this.refreshing) return
        this.jobs = []
        this.notify()
      }, 1500)
    }

    const summary = summarizeRefresh(this.jobs, aborted)
    this.say("apps.refreshDone", { done: summary.refreshed, total: summary.total },
      summary.refreshed === summary.total ? "ok" : "warn")
    return summary
  }

  private async refreshPhoneDevice(targets: InstalledRecord[], bag: Record<string, string>, options: RefreshOptions): Promise<void> {
    try {
      const plan = await deviceLinkPlan(this.context(), options.background === true)
      if (plan.kind === "rp") this.say("apps.address", { address: plan.address })
      else this.say("apps.addressDirect", { name: plan.label })
      const device = await deviceLinkForPlan(plan, message => this.sayRaw(message))
      try {
        await this.refreshOver(device, bag, targets)
      } finally {
        await device.close().catch((error: unknown) => this.sayRaw(this.describe(error), "warn"))
      }
    } catch (error) {
      const reason = this.describe(error)
      for (const job of this.jobs.filter(job => job.device === null && job.state === "pending")) this.failJob(job.device, job.bundleId, reason)
      this.say("apps.refreshAborted", { message: reason }, "error")
    }
  }

  private async refreshTvDevice(tv: TvRecord, bag: Record<string, string>, targets: TvInstalledRecord[]): Promise<void> {
    let session: TvSession | null = null
    try {
      const tvSession = await openTvLink(tv, { onStep: message => this.sayRaw(message) })
      session = tvSession
      const store = new TvInstalledStore()
      const facts = await readTvFacts(tvSession)
      const gone = missingRecords(targets, facts.apps)
      for (const record of gone) {
        store.forget(tv.udid, record.identifier)
        this.say("apps.forgotten", { name: record.name })
      }
      const goneIds = new Set(gone.map(record => record.identifier))
      if (gone.length > 0) {
        this.jobs = this.jobs.filter(job => !(job.device === tv.udid && goneIds.has(job.bundleId)))
        this.notify()
      }
      const renewed: string[] = []
      await refreshEach<RefreshAccount>(targets.filter(record => !goneIds.has(record.identifier)), {
        isStopped: () => this.refreshStop,
        isListed: identifier => this.jobs.some(job => job.device === tv.udid && job.bundleId === identifier),
        accountOf: record => this.refreshTvAccountOf(tv.udid, record, facts.apps),
        open: key => this.openRefreshAccount(key, bag),
        renew: async (record, { teamId }, { client, appIds, certificates }) => {
          const profile = await fetchRenewedProfile({
            record,
            signed: facts.apps.find(app => app.bundleIdentifier === record.identifier)?.entitlements ?? {},
            teamId, client, appIds, certificates, say: this.sayFor,
            platform: "tvos",
            onCertificateStatus: status => store.setCertificateStatus(tv.udid, record.identifier, status),
          })
          const profiles = await openTvProfileStore(tvSession)
          try {
            await profiles.install(profile.raw)
          } finally {
            await profiles.close()
          }
          store.updateDates(tv.udid, record.identifier, profile)
          if (record.certificateSerial !== null) store.setCertificateStatus(tv.udid, record.identifier, "valid")
          if (record.deviceState === "stale") store.setDeviceStates(tv.udid, [{ identifier: record.identifier, state: "ours" }])
          if (profile.applicationIdentifier !== null) renewed.push(profile.applicationIdentifier)
        },
        onStart: record => {
          this.setJob(tv.udid, record.identifier, { state: "working" })
          this.say("apps.refreshing", { name: record.name })
        },
        onDone: record => {
          this.setJob(tv.udid, record.identifier, { state: "done" })
          this.say("apps.refreshed", { name: record.name }, "ok")
        },
        onFailed: (record, error) => {
          const reason = this.describe(error)
          this.failJob(tv.udid, record.identifier, reason)
          this.say("apps.refreshFailed", { name: record.name, message: reason }, "error")
        },
      })
      if (renewed.length > 0) {
        try {
          const profiles = await openTvProfileStore(tvSession)
          let count = 0
          try {
            count = await removeSupersededProfiles(profiles, renewed, false)
          } finally {
            await profiles.close()
          }
          if (count > 0) this.say("apps.profilesTidied", { count })
        } catch (error) {
          this.say("apps.profilesTidyFailed", { message: this.describe(error) }, "warn")
        }
      }
      await this.syncReminders()
    } catch (error) {
      const wrapped = error instanceof TvTunnelPortError ? new StepError("install.tvTunnelNotFound", { ip: error.ip }) : error
      const reason = this.describe(wrapped)
      for (const job of this.jobs.filter(job => job.device === tv.udid && job.state === "pending")) this.failJob(job.device, job.bundleId, reason)
      this.say("apps.refreshAborted", { message: reason }, "error")
    } finally {
      if (session !== null) await session.close().catch(() => {})
    }
  }

  private refreshTvAccountOf(tvUdid: string, record: InstalledRecord, apps: DeviceApp[]): AccountKey {
    const app = apps.find(candidate => candidate.bundleIdentifier === record.identifier)
    if (app === undefined) throw new StepError("apps.forgotten", { name: record.name })
    if (isSignedElsewhere(record, app)) {
      new TvInstalledStore().setDeviceStates(tvUdid, [{ identifier: record.identifier, state: "foreign" }])
      throw new StepError("apps.signedElsewhere", { name: record.name })
    }
    const account = record.account.trim() || this.savedAccount || ""
    const teamId = record.teamId.trim() || loadTeam(account)
    if (account === "" || teamId === "") throw new StepError("apps.refreshNoTeam")
    return { account, teamId }
  }
  get refreshSummary(): RefreshSummary {
    return summarizeRefresh(this.jobs)
  }

  async syncReminders(): Promise<void> {
    try {
      await this.reminders?.sync([...this.installedApps, ...this.installedTvApps])
    } catch (error) {
      this.say("reminder.failed", { message: this.describe(error) }, "warn")
    }
  }

  private setJob(device: string | null, bundleId: string, patch: Partial<RefreshJob>): void {
    this.jobs = this.jobs.map(job => job.device === device && job.bundleId === bundleId ? { ...job, ...patch } : job)
    this.notify()
  }

  private failJob(device: string | null, bundleId: string, reason: string): void {
    if (device === null) updateRefreshFailure(bundleId, reason)
    else new TvInstalledStore().setRefreshFailure(device, bundleId, reason)
    this.setJob(device, bundleId, { state: "failed", reason })
  }

  private async refreshOver(device: DeviceLink, bag: Record<string, string>, targets: InstalledRecord[]): Promise<void> {
    const apps = await this.readApps(device)
    this.forgetMissing(apps)
    const renewed: string[] = []
    await refreshEach<RefreshAccount>(targets, {
      isStopped: () => this.refreshStop,
      isListed: identifier => this.jobs.some(job => job.bundleId === identifier),
      accountOf: record => this.refreshAccountOf(record, apps),
      open: key => this.openRefreshAccount(key, bag),
      renew: async (record, { teamId }, { client, appIds, certificates }) => {
        const profile = await fetchRenewedProfile({
          record, signed: apps.find(app => app.bundleIdentifier === record.identifier)?.entitlements ?? {},
          teamId, client, appIds, certificates, say: this.sayFor,
        })
        await this.withProfileStore(device, store => store.install(profile.raw))
        updateInstalledDates(record.identifier, profile)
        if (record.certificateSerial !== null) updateCertificateStatus(record.identifier, "valid")
        if (record.deviceState === "stale") updateDeviceStates([{ identifier: record.identifier, state: "ours" }])
        if (profile.applicationIdentifier !== null) renewed.push(profile.applicationIdentifier)
      },
      onStart: record => {
        this.setJob(null, record.identifier, { state: "working" })
        this.say("apps.refreshing", { name: record.name })
      },
      onDone: record => {
        this.setJob(null, record.identifier, { state: "done" })
        this.say("apps.refreshed", { name: record.name }, "ok")
      },
      onFailed: (record, error) => {
        const reason = this.describe(error)
        this.failJob(null, record.identifier, reason)
        this.say("apps.refreshFailed", { name: record.name, message: reason }, "error")
      },
    })
    await this.syncReminders()
    if (renewed.length > 0) await this.tidyProfiles(device, renewed)
  }

  private refreshAccountOf(record: InstalledRecord, apps: DeviceApp[]): AccountKey {
    const app = apps.find(candidate => candidate.bundleIdentifier === record.identifier)
    if (app === undefined) throw new StepError("apps.forgotten", { name: record.name })
    if (isSignedElsewhere(record, app)) {
      updateDeviceStates([{ identifier: record.identifier, state: "foreign" }])
      throw new StepError("apps.signedElsewhere", { name: record.name })
    }
    const account = record.account.trim() || this.savedAccount || ""
    const teamId = record.teamId.trim() || loadTeam(account)
    if (account === "" || teamId === "") throw new StepError("apps.refreshNoTeam")
    return { account, teamId }
  }

  private async openRefreshAccount({ account, teamId }: AccountKey, bag: Record<string, string>): Promise<RefreshAccount> {
    const client = await openSavedSession(account, this.sayFor, bag, provisioningFrom(bag))
    if (client === null) throw new StepError("identity.noSession", { email: account })
    this.say("apps.session", { email: account })
    const { appIds, maxQuantity } = await client.listAppIds(teamId)
    saveAppIdQuota(account, { used: appIds.length, total: maxQuantity ?? 10, updatedAt: new Date().toISOString() })
    this.say("apps.listing", { count: appIds.length })
    const certificates = await client.listCertificates(teamId)
    this.say("apps.certificates", { count: certificates.length })
    return { client, appIds, certificates }
  }

  /** Stops the run after the app being refreshed; a profile install is not interrupted. */
  cancelRefresh(): void {
    if (!this.refreshing) return
    this.refreshStop = true
    this.say("apps.stopping", undefined, "warn")
    this.notify()
  }

  /**
   * Asks the device what it really holds, once, because someone asked.
   *
   * This is the only thing on the Apps page that reads the device, and it is a person's decision —
   * the page itself never opens a link. What it answers is kept on the records, so from then on a
   * row that was re-signed elsewhere, or removed, says so instead of carrying a countdown.
   */
  async checkDeviceRecords(): Promise<DeviceCheckSummary> {
    const nothing = (key: TranslationKey): DeviceCheckSummary => ({
      ok: false, total: 0, ours: 0, missing: 0, foreign: 0, stale: 0, message: this.t(key),
    })
    if (this.checkingDevice || this.refreshing || this.isRunning) {
      this.say("log.busy", undefined, "warn")
      return nothing("log.busy")
    }
    const phone = this.installedApps
    const tvStore = new TvInstalledStore()
    const tvRecords = tvStore.list()
    if (phone.length === 0 && tvRecords.length === 0) return nothing("apps.empty")

    this.checkingDevice = true
    this.notify()
    this.say("apps.checkBegin", { count: phone.length + tvRecords.length })
    const checked: { identifier: string, state: DeviceState }[] = []
    const failures: string[] = []
    try {
      if (phone.length > 0) {
        try {
          checked.push(...await this.checkPhoneRecords(phone))
        } catch (error) {
          const reason = this.describe(error)
          failures.push(reason)
          this.say("apps.checkFailed", { message: reason }, "error")
        }
      }
      for (const tvUdid of [...new Set(tvRecords.map(record => record.tvUdid))]) {
        const records = tvRecords.filter(record => record.tvUdid === tvUdid)
        const tv = new TvRecordStore().get(tvUdid)
        try {
          if (tv === null) throw new StepError("install.tvNotPaired", { udid: tvUdid })
          checked.push(...await this.checkTvRecords(tv, records))
        } catch (error) {
          const reason = `${tv?.name ?? tvUdid}: ${this.describe(error)}`
          failures.push(reason)
          this.say("apps.checkFailed", { message: reason }, "error")
        }
      }
      await this.syncReminders()
      const count = (state: DeviceState) => checked.filter(entry => entry.state === state).length
      const summary: DeviceCheckSummary = {
        ok: failures.length === 0,
        total: checked.length,
        ours: count("ours"),
        missing: count("missing"),
        foreign: count("foreign"),
        stale: count("stale"),
        message: failures.length > 0 ? failures.join("; ") : null,
      }
      if (checked.length > 0) {
        this.say("apps.checkDone", {
          ours: summary.ours, missing: summary.missing, foreign: summary.foreign, stale: summary.stale,
        }, failures.length === 0 ? "ok" : "warn")
      }
      return summary
    } finally {
      this.checkingDevice = false
      this.notify()
    }
  }

  private async checkPhoneRecords(records: InstalledRecord[]): Promise<{ identifier: string, state: DeviceState }[]> {
    const plan = await deviceLinkPlan(this.context(), false, "apps.checkNeedsDevice")
    if (plan.kind === "rp") this.say("apps.address", { address: plan.address })
    else this.say("apps.addressDirect", { name: plan.label })
    const device = await deviceLinkForPlan(plan, message => this.sayRaw(message))
    let facts: DeviceFacts
    try {
      facts = await this.readDevice(device)
    } finally {
      await device.close()
    }
    const states = records.map(record => ({ identifier: record.identifier, state: deviceStateOf(record, facts) }))
    updateDeviceStates(states)
    this.forgetMissing(facts.apps)
    return states
  }

  private async checkTvRecords(tv: TvRecord, records: TvInstalledRecord[]): Promise<{ identifier: string, state: DeviceState }[]> {
    const session = await openTvFor(tv, this.context())
    try {
      const facts = await readTvFacts(session)
      const states = records.map(record => ({ identifier: record.identifier, state: deviceStateOf(record, facts) }))
      const store = new TvInstalledStore()
      store.setDeviceStates(tv.udid, states)
      const gone = missingRecords(records, facts.apps)
      for (const record of gone) {
        store.forget(tv.udid, record.identifier)
        this.say("apps.forgotten", { name: record.name })
      }
      const goneIds = new Set(gone.map(record => record.identifier))
      if (gone.length > 0) {
        this.jobs = this.jobs.filter(job => !(job.device === tv.udid && goneIds.has(job.bundleId)))
        this.notify()
      }
      return states
    } finally {
      await session.close().catch(() => {})
    }
  }

  private async readApps(device: DeviceLink): Promise<DeviceApp[]> {
    const installer = await InstallationProxy.connect(
      await device.open(SERVICES.installationProxy), "installer")
    try {
      const apps = Object.entries(await installer.lookup()).map(([identifier, info]) => deviceAppFrom(identifier, info))
      if (apps.length === 0) throw new StepError("apps.deviceListEmpty")
      return apps
    } finally {
      await installer.disconnect()
    }
  }

  private async withProfileStore<T>(device: DeviceLink, use: (store: MisagentClient) => Promise<T>): Promise<T> {
    const store = await MisagentClient.connect(await device.open(SERVICES.misagent), "misagent")
    try {
      return await use(store)
    } finally {
      await store.disconnect()
    }
  }

  private async tidyProfiles(device: DeviceLink, applicationIdentifiers: string[]): Promise<void> {
    try {
      const count = await this.withProfileStore(device, store => removeSupersededProfiles(store, applicationIdentifiers))
      if (count > 0) this.say("apps.profilesTidied", { count })
    } catch (error) {
      this.say("apps.profilesTidyFailed", { message: this.describe(error) }, "warn")
    }
  }

  private async readDevice(device: DeviceLink): Promise<DeviceFacts> {
    const apps = await this.readApps(device)
    const raw = await this.withProfileStore(device, store => store.copyAll())
    const profiles: DeviceProfile[] = readableProfiles(raw).flatMap(profile => {
      const split = splitApplicationIdentifier(profile.applicationIdentifier ?? "")
      return split === null
        ? []
        : [{ applicationIdentifier: split.applicationIdentifier, expirationDate: profile.expirationDate }]
    })
    return { apps, profiles }
  }

  // MARK: what a milestone's popup names

  /** The six digits the device is asking for while it pairs, or null when none is up. */
  get pairingCode(): string | null {
    const pin = (Storage.get<string>("pair.pin") ?? "").trim()
    return pin.length === 0 ? null : pin
  }

  /** The app the last successful install put on the device, or null when none has. */
  get installedApp(): { name: string, version: string, trust: InstallTrust } | null {
    const name = (Storage.get<string>("install.name") ?? "").trim()
    if (name.length === 0) return null
    const trust = Storage.get<string>("install.trust")
    return {
      name,
      version: (Storage.get<string>("install.version") ?? "").trim(),
      trust: trust === "none" || trust === "developer" ? trust : "appleId",
    }
  }

  /**
   * The certificate the last install left ready to hand over, or null when it left none.
   *
   * Only LiveContainer produces one: its own app group cannot be written from here, so the
   * certificate travels in a URL its scheme takes (`lib/livecontainer.ts`).
   */
  get certificatePush(): string | null {
    const url = (Storage.get<string>(CERTIFICATE_KEY) ?? "").trim()
    return url.length === 0 ? null : url
  }

  /** The URL the last push was for, and how it went. Kept so it is not reported as pending later. */
  private pushedURL: string | null = null
  private pushedSent = false

  /** Whether the certificate this install prepared has been handed over, and whether it took. */
  get certificatePushState(): "idle" | "sent" | "failed" {
    if (this.pushedURL === null || this.pushedURL !== this.certificatePush) return "idle"
    return this.pushedSent ? "sent" : "failed"
  }

  /**
   * Opens LiveContainer's own scheme with this account's certificate in it.
   *
   * LiveContainer keeps the certificate in its app group and signs the apps it runs with it; on
   * iOS 26 it runs none at all until it has one. It has to be trusted to open at all, which is the
   * step before this one.
   */
  async pushCertificate(): Promise<boolean> {
    const url = this.certificatePush
    if (url === null) return false
    let opened = false
    try {
      opened = await Safari.openURL(url)
    } catch {
      opened = false
    }
    this.pushedURL = url
    this.pushedSent = opened
    const refused = this.installedApp?.trust === "none" ? "install.certificateNotOpened" : "install.certificateRefused"
    this.say(opened ? "install.certificateSent" : refused, {}, opened ? "ok" : "warn")
    this.notify()
    return opened
  }

  get pairingMode(): PairingMode {
    return effectiveConnection().pairing ?? "rp"
  }

  setPairingMode(mode: PairingMode): void {
    if (this.isRunning) throw new Error("Cannot switch pairing mode while installing")
    const current = loadConnectionSettings()
    saveConnectionSettings({ ...current, pairing: mode })
    this.reset("reflection")
    this.reset("pair")
    this.reset("install")
    this.notify()
  }

  /**
   * Whether this script holds a pairing record, whatever is or is not on disk.
   *
   * The record in `Storage` is what pairs and what gets exported — the file is written from it on
   * demand — so a pairing made before that file existed still counts.
   */
  get hasPairingRecord(): boolean {
    return new PairStore().hasRecord()
  }

  /** Imports a complete pairing record, replacing the host identity and device selection together. */
  async importPairingRecord(input: Bytes | string): Promise<void> {
    if (this.isRunning) throw new Error("Cannot import while installing")
    const { udid, name } = await new PairStore().importRecord(input)
    Storage.set("device.udid", udid)
    Storage.set("device.name", name)
    this.reset("pair")
    this.reset("install")
    this.notify()
  }

  importLockdownRecord(input: Bytes | string): { record: LockdownRecord, includesRemotePairing: boolean } {
    if (this.isRunning) throw new Error("Cannot import while installing")
    const record = saveLockdownRecord(input)
    this.reset("pair")
    this.reset("install")
    this.notify()
    return { record, includesRemotePairing: holdsRemotePairing(input) }
  }

  removeLockdownRecord(): void {
    if (this.isRunning) throw new Error("Cannot remove while installing")
    clearLockdownRecord()
    this.reset("pair")
    this.reset("install")
    this.notify()
  }

  /** Serialized record for file export or clipboard. Contains the host private key. */
  pairingExport(format: PairingExportFormat): Bytes | string | null {
    const file = new PairStore().load()
    if (file === null) return null
    return exportPairingRecord(file, (Storage.get<string>("device.udid") ?? "").trim(),
      (Storage.get<string>("device.name") ?? "").trim(), format)
  }

  /** Serialized Lockdownd record for file export or clipboard. Contains the host private key. */
  lockdownExport(format: LockdownExportFormat): Bytes | string | null {
    return exportLockdownRecord(format)
  }

  /** The iPhone the last successful pairing was with, or null when none has paired. */
  get pairedDevice(): { name: string, udid: string } | null {
    if (this.pairingMode === "lockdown") {
      const record = loadLockdownRecord()
      if (record === null) return null
      const name = record.deviceName.trim().length > 0 ? record.deviceName.trim() : "iPhone"
      return { name, udid: record.udid.trim() }
    }
    const name = (Storage.get<string>("device.name") ?? "").trim()
    if (name.length === 0) return null
    return { name, udid: (Storage.get<string>("device.udid") ?? "").trim() }
  }

  /** The catalogue key a step failed with, when it failed with one. */
  failureKeyOf(id: StepId): TranslationKey | null {
    return this.failureKeys.get(id) ?? null
  }

  /** Ends a pairing that is still waiting for the device; see `stopWaitingForDevice`. */
  cancelPairing(): void {
    stopWaitingForDevice?.()
  }

  // MARK: mutation

  say(key: TranslationKey, params?: Record<string, string | number>, level: LogLevel = "info") {
    this.push(this.t(key, params), level)
  }

  /** For raw device output that is not a catalogue string. Still redacted. */
  sayRaw(text: string, level: LogLevel = "info") {
    this.push(text, level)
  }

  private push(text: string, level: LogLevel) {
    this.lines.push({ at: new Date(), level, text: redact(text) })
    // Keep memory bounded; the log is a debug console, not an archive.
    if (this.lines.length > 500) this.lines.splice(0, this.lines.length - 500)
    this.notify()
  }

  private setState(id: StepId, state: StepState, detail = "") {
    this.state.set(id, state)
    this.progress.delete(id)
    if (detail.length > 0) this.details.set(id, detail)
    this.notify()
  }

  private setProgress(id: StepId, update: StepProgress | null) {
    if (this.stateOf(id) !== "running") return
    const before = this.progress.get(id) ?? null
    if (update === null) this.progress.delete(id)
    else this.progress.set(id, update)
    const now = Date.now()
    const turned = before?.phase !== update?.phase
    if (!turned && now - this.lastProgressNotice < 250) return
    this.lastProgressNotice = now
    this.notifyProgress()
  }

  reset(id: StepId) {
    this.details.delete(id)
    this.failureKeys.delete(id)
    this.setState(id, "pending")
  }

  clearLog() {
    this.lines.length = 0
    this.notify()
  }

  /** How many `runAll` loops are open, so a step outside one knows it is the whole run. */
  private batch = 0
  private runCache: RunCache | null = null

  /**
   * The machine on this device is started on demand and released when the work that needed it is over.
   */
  private releaseLocalAnisette(): void {
    if (this.batch > 0 || !localAnisetteIsRunning()) return
    stopLocalAnisette()
  }

  async runStep(id: StepId, forcePairing = false): Promise<void> {
    const step = this.steps.find(s => s.id === id)
    if (step === undefined) throw new Error(`unknown step ${id}`)
    if (this.isRunning) {
      this.say("log.busy", undefined, "warn")
      return
    }

    const ctx = this.context(forcePairing, id)

    if (step.run === undefined) {
      const reasonKey: TranslationKey = step.blockedKey ?? "state.blocked"
      this.setState(id, "blocked", this.t(reasonKey))
      this.say("log.stepBlocked", { title: this.titleOf(step), reason: this.t(reasonKey) }, "warn")
      return
    }

    this.setState(id, "running", "")
    this.failureKeys.delete(id)
    this.say("log.stepBegin", { title: this.titleOf(step) })
    const t0 = Date.now()
    try {
      await step.run(ctx)
      if (id === "install" && ctx.build?.source === "import") this.discardImportedIpa()
      const seconds = ((Date.now() - t0) / 1000).toFixed(1)
      this.setState(id, "done", this.t("log.stepFinishedIn", { title: this.titleOf(step), seconds }))
      this.say("log.stepDone", { title: this.titleOf(step) }, "ok")
      if (id === "install") void this.syncReminders()
    } catch (e) {
      if (e instanceof StepError) this.failureKeys.set(id, e.key)
      const detail = this.describe(e)
      this.setState(id, "failed", detail)
      this.say("log.stepFailed", { title: this.titleOf(step), message: detail }, "error")
    } finally {
      this.releaseLocalAnisette()
    }
  }

  /** What a step runs with; an account switch signs in through the same context. */
  private context(forcePairing = false, step: StepId | null = null): EngineContext {
    return {
      forcePairing,
      requestMoreMemory: this.requestMoreMemory,
      customBundleId: this.customBundleId ?? undefined,
      tvUdid: this.tvTargetUdid ?? undefined,
      cache: this.runCache ?? new RunCache(),
      ...(step === null ? {} : { progress: (update: StepProgress | null) => this.setProgress(step, update) }),
      say: (key, params, level) => this.say(key, params, level),
      sayRaw: (text, level) => this.sayRaw(text, level),
      t: this.t,
      directory: this.directory,
      surface: this.surface,
      build: this.target !== null
        ? { source: "source", target: this.target }
        : this.installSource === "import"
          ? { source: "import", ipa: this.importedIpa }
          : { source: this.installSource, channel: this.releaseChannel, version: this.selectedVersion },
    }
  }

  /** An error as the log shows it: a step's key translated, anything else its own message. */
  private describe(error: unknown): string {
    if (error instanceof StepError) return this.t(error.key, error.params)
    return error instanceof Error ? error.message : String(error)
  }

  /**
   * `say` as a value, for the calls that take one.
   *
   * A detached method loses `this`, and with it the translator: passing `this.say` into a helper
   * that calls it as a plain function fails on the first line it logs.
   */
  private get sayFor(): EngineContext["say"] {
    return (key, params, level) => this.say(key, params, level)
  }

  /** Runs every gate in order, stopping at the first failure or unavailable gate. */
  async runAll(): Promise<void> {
    this.batch += 1
    if (this.batch === 1) this.runCache = new RunCache()
    try {
      for (const step of this.steps) {
        if (this.stateOf(step.id) === "done") {
          this.say("log.skipDone", { title: this.titleOf(step) })
          continue
        }
        await this.runStep(step.id)
        const after = this.stateOf(step.id)
        if (after === "failed" || after === "blocked") {
          this.say("log.stoppedAt", { title: this.titleOf(step) })
          return
        }
      }
      this.say("log.allDone", undefined, "ok")
      if (this.stateOf("install") === "done" && this.customBundleId !== null) {
        Storage.remove(CUSTOM_BUNDLE_KEY)
        this.notify()
      }
    } finally {
      this.batch -= 1
      if (this.batch === 0) this.runCache = null
      this.releaseLocalAnisette()
      if (this.batch === 0) this.notify()
    }
  }
}

// MARK: - prompts

/** One line of text from the user. `null` means they cancelled. */
async function ask(
  ctx: EngineContext,
  titleKey: TranslationKey,
  defaultValue: string,
  obscure: boolean,
  detail?: string,
): Promise<string | null> {
  const result = await (globalThis as any).Dialog.prompt({
    title: ctx.t(titleKey),
    message: detail === undefined ? undefined : ctx.t("signin.code.sentTo", { number: detail }),
    defaultValue,
    obscureText: obscure,
    selectAll: true,
  })
  return result === undefined ? null : result
}

/**
 * A choice between named options. Index, or `null` when the sheet was dismissed.
 *
 * Reached through `globalThis` for the same reason `ask` is: at runtime `Dialog` is a global, and
 * a test can put a person in its place to see what the sheet was asked to offer.
 */
async function choose(
  title: string, message: string, actions: { label: string, destructive?: boolean }[],
): Promise<number | null> {
  const result = await (globalThis as any).Dialog.actionSheet({ title, message, actions })
  return typeof result === "number" ? result : null
}

/** Yes or no for something that cannot be undone. */
async function confirm(title: string, message: string, confirmLabel: string): Promise<boolean> {
  return (await (globalThis as any).Dialog.confirm({ title, message, confirmLabel })) === true
}

// MARK: - anisette

/** The community list, fetched once per run: the live one, or the snapshot when it can't be. */
let anisetteServerList: AnisetteServerEntry[] | null = null

async function loadAnisetteServers(ctx: { say: EngineContext["say"] }): Promise<AnisetteServerEntry[]> {
  if (anisetteServerList !== null) return anisetteServerList
  const { servers, live } = await fetchAnisetteServers()
  anisetteServerList = servers
  ctx.say(live ? "signin.anisetteList" : "signin.anisetteListFallback", { count: servers.length }, live ? undefined : "warn")
  return servers
}

/**
 * The machine on this device, started on first use. It goes first in the candidate order: it is
 * the only one that cannot be somebody else's to take down. A failure here is not fatal — the
 * list behind it is.
 */
async function localAnisetteCandidate(ctx: { say: EngineContext["say"] }): Promise<string[]> {
  try {
    return [await startLocalAnisette()]
  } catch (error) {
    ctx.say("signin.anisetteLocalFailed", { message: error instanceof Error ? error.message : String(error) }, "warn")
    return []
  }
}

/** Connect to one anisette server, and bring up an identity it accepts for `claim`. */
async function connectAnisette(
  ctx: { say: EngineContext["say"] },
  bag: Record<string, string>,
  provisioning: ProvisioningUrls,
  url: string,
  machine: MachineProfile,
  identityKey = "",
  claim: AnisetteClaim = "advertised",
): Promise<AnisetteServer> {
  ctx.say("signin.connectingAnisette", { server: url })
  const server = await AnisetteServer.connect(url, undefined, claim, machine)
  await selectIdentity(server, provisioning, new GrandSlam(bag, server).postPlist, undefined, false, identityKey)
  return server
}

/**
 * Bring up an anisette server with a usable identity, preferring the one a saved token
 * belongs to. `selectIdentity` does the interesting part: it reloads a remembered identity
 * for that server, reuses one that still works, or provisions a fresh one.
 *
 * The order is the app's (`AnisetteServer.candidates`): the pick, the rest of its ADI library,
 * then the Windows servers, then the Android ones — the macOS servers last, since Apple asked an
 * account with trusted devices for a code by text through them and then refused to send one.
 */
async function bringUpAnisette(
  ctx: { say: EngineContext["say"] },
  bag: Record<string, string>,
  provisioning: ProvisioningUrls,
  preferred: string,
  machine: MachineProfile,
  /** The identity the saved token was issued to, which the table is not allowed to overrule. */
  identityKey = "",
): Promise<AnisetteServer> {
  const servers = await loadAnisetteServers(ctx)
  // A saved token belongs to the machine it was issued to, so a call that names a server keeps
  // that server first; the local machine only has to be running if it is the one named.
  if (isLocalAnisette(preferred)) {
    try {
      await startLocalAnisette()
    } catch (error) {
      ctx.say("signin.anisetteLocalFailed", { message: error instanceof Error ? error.message : String(error) }, "warn")
    }
  }
  const candidates = anisetteCandidates(preferred, servers)
  let lastError = ""

  for (const url of candidates) {
    try {
      return await connectAnisette(
        ctx, bag, provisioning, url, machine, url === preferred ? identityKey : "",
        rememberedClaim(url) ?? "advertised",
      )
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      ctx.say("signin.anisetteFailed", { server: url, message: lastError }, "warn")
    }
  }
  throw new StepError("signin.noAnisette", { message: lastError })
}

// MARK: - what a failed attempt means

/**
 * Apple's rate limit (HTTP 429). Switching anisette servers doesn't avoid it, and every attempt
 * can extend the wait, so the sign-in stops.
 */
function isAppleRateLimit(error: unknown): boolean {
  if (error instanceof AppleHttpError && error.status === 429) return true
  const message = textOf(error).toLowerCase()
  return message.includes("apple.com") && message.includes("429 too many requests")
}

/** GrandSlam -20209: Apple locked the account until it is reset at iForgot. */
function isAccountLocked(error: unknown): boolean {
  if (error instanceof AccountLockedError) return true
  if (error instanceof GrandSlamError && error.code === -20209) return true
  const message = textOf(error).toLowerCase()
  return message.includes("-20209") || message.includes("locked for security reasons") || message.includes("iforgot")
}

/**
 * Apple's answers that mean the machine identity itself is the problem: -22410 ("could not be
 * completed"), -45061 (provisioned with another ADI library), -80045 / -80046 (an Android-library
 * identity, which Apple refuses at the token request), and -23782 (the old Mac a macOS-library
 * server names). A new identity through the same server is the fix; more codes, another password
 * or another server are not.
 */
const STALE_IDENTITY_CODES = [-22410, -45061, -80045, -80046, -23782]

export function isStaleAnisette(error: unknown): boolean {
  if (error instanceof AnisetteNotProvisionedError) return true
  if (error instanceof GrandSlamError) return STALE_IDENTITY_CODES.includes(error.code)
  return false
}

/** Apple developer error 1102: the account's owner is too young for developer services. */
function isUnderageError(error: unknown): boolean {
  if (error instanceof PortalError && error.code === 1102) return true
  const message = textOf(error).toLowerCase()
  return message.includes("developer error 1102") || message.includes("error 1102")
}

/** Apple developer error 2160: the account's email address isn't verified yet. */
function isEmailUnverifiedError(error: unknown): boolean {
  if (error instanceof PortalError && error.code === 2160) return true
  const message = textOf(error).toLowerCase()
  return message.includes("developer error 2160") || message.includes("error 2160")
}

/** Attempts in a row that never reached Apple before the sign-in gives up on the servers. */
const APPLE_UNREACHABLE_LIMIT = 2

/**
 * An attempt that never reached Apple: no HTTP status and no GrandSlam code came back, so the
 * request could not be sent at all. Every anisette server starts with the same request to Apple's
 * sign-in server, so more of them would fail the same way.
 */
function isAppleUnreachable(error: unknown): boolean {
  if (error instanceof AppleHttpError || error instanceof GrandSlamError || error instanceof StepError) return false
  if (error instanceof AnisetteNotProvisionedError) return false
  return true
}

function textOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// MARK: - the saved session, and the portal it opens

/** The two anisette provisioning endpoints, which live in the URL bag. */
export function provisioningFrom(bag: Record<string, string>): ProvisioningUrls {
  const start = bag["midStartProvisioning"]
  const finish = bag["midFinishProvisioning"]
  if (start === undefined || finish === undefined) {
    throw new Error("the URL bag carried no anisette provisioning endpoints")
  }
  return { midStartProvisioning: start, midFinishProvisioning: finish }
}

/**
 * The portal client for a saved session, or null when the account has none that is still usable.
 *
 * Sign-in uses this to skip the password; a probe uses it to reach the portal without one. Both
 * matter: the token belongs to the anisette identity it was issued for, so the same server has to
 * be brought back up before the token means anything. Throws the same way sign-in would — a stale
 * session and an unreachable anisette server are both the caller's to decide about.
 */
export async function openSavedSession(
  email: string,
  say: EngineContext["say"],
  bag: Record<string, string>,
  provisioning: ProvisioningUrls,
): Promise<PortalClient | null> {
  const saved = loadSession(email)
  if (saved === null || !isSessionUsable(saved)) return null
  const anisette = await bringUpAnisette(
    { say }, bag, provisioning, saved.anisette.server, readMachineProfile(saved.anisette.machine), saved.anisette.identityKey,
  )
  return new PortalClient(anisette, saved.token, saved.adsid)
}

function cacheOf(ctx: EngineContext): RunCache {
  ctx.cache ??= new RunCache()
  return ctx.cache
}

function urlBag(ctx: EngineContext): Promise<Record<string, string>> {
  return cacheOf(ctx).once("bag", () => fetchUrlBag(GSA_CLIENT_INFO, GSA_USER_AGENT))
}

function portalKey(email: string): string {
  return `portal:${email.toLowerCase()}:${loadSession(email)?.token ?? ""}`
}

async function savedPortal(ctx: EngineContext, email: string): Promise<PortalClient | null> {
  const bag = await urlBag(ctx)
  return cacheOf(ctx).once(portalKey(email), () => openSavedSession(email, ctx.say, bag, provisioningFrom(bag)))
}

function teamsOf(ctx: EngineContext, client: PortalClient): Promise<Team[]> {
  return cacheOf(ctx).once(`teams:${client.token}`, () => client.listTeams())
}

function adoptPortal(ctx: EngineContext, email: string, client: PortalClient, teams: Team[]): void {
  cacheOf(ctx).put(portalKey(email), client)
  cacheOf(ctx).put(`teams:${client.token}`, teams)
}

type SigningKey = Awaited<ReturnType<typeof loadOrCreateSigningKey>>["key"]
type SigningIdentity = Awaited<ReturnType<typeof ensureSigningIdentity>>

function signingIdentityFor(
  ctx: EngineContext, client: PortalClient, teamId: string, key: SigningKey,
): Promise<SigningIdentity> {
  return cacheOf(ctx).once(`identity:${client.token}:${teamId}`, () => ensureSigningIdentity(client, teamId, key, {
    onCertificateLimit: certificates => askWhichCertificateToRevoke(ctx.t, certificates),
  }))
}

// MARK: - the identity's two questions

/**
 * Which team signs the app.
 *
 * A free Apple ID is on one team, so the question is usually not worth asking; an account that
 * belongs to a real team has several, and which of them signs is the account holder's to say.
 */
export async function chooseTeam(t: Translate, teams: Team[]): Promise<Team> {
  if (teams.length === 0) throw new StepError("identity.noTeams")
  if (teams.length === 1) return teams[0]

  const index = await choose(
    t("identity.team.title"), t("identity.team.message"),
    teams.map(team => ({ label: `${team.name} — ${team.teamId}` })),
  )
  const team = index === null ? undefined : teams[index]
  if (team === undefined) throw new StepError("identity.teamCancelled")
  return team
}

/** How a certificate reads in a list: what it is called, and the serial that identifies it. */
function certificateLabel(certificate: DeveloperCertificate): string {
  const name = certificate.name.length > 0 ? certificate.name : certificate.machineName ?? "unnamed"
  return certificate.serialNumber === null ? name : `${name} — ${certificate.serialNumber}`
}

/**
 * Which certificate to give up when Apple says the account is full (7460).
 *
 * Revoking one stops every app already signed with it from launching — including apps this project
 * never signed — so it is chosen from a list, then confirmed, and anything short of a clear yes
 * leaves the certificates alone. `null` means "revoke nothing", which ends the step instead of
 * spending another attempt.
 */
export async function askWhichCertificateToRevoke(
  t: Translate, certificates: DeveloperCertificate[],
): Promise<string | null> {
  const revocable = certificates.filter(certificate => certificate.serialNumber !== null)
  if (revocable.length === 0) return null

  const index = await choose(
    t("identity.revoke.title"), t("identity.revoke.message"),
    revocable.map(certificate => ({ label: certificateLabel(certificate), destructive: true })),
  )
  const chosen = index === null ? undefined : revocable[index]
  if (chosen === undefined || chosen.serialNumber === null) return null

  const sure = await confirm(
    t("identity.revoke.title"),
    t("identity.revoke.confirm", { name: certificateLabel(chosen) }),
    t("identity.revoke.button"),
  )
  return sure ? chosen.serialNumber : null
}

// MARK: - an app already there under another signature

type InstallTalk = Pick<EngineContext, "t" | "say">
type AppLink = Pick<DeviceLink, "open">

async function withInstaller<T>(device: AppLink, body: (proxy: InstallationProxy) => Promise<T>): Promise<T> {
  const proxy = await InstallationProxy.connect(await device.open(SERVICES.installationProxy), "signet-installed")
  try {
    return await body(proxy)
  } finally {
    await proxy.disconnect()
  }
}

export async function mustReplace(
  ctx: InstallTalk, device: AppLink, app: { identifier: string, name: string }, claimed: () => Promise<string>,
): Promise<boolean> {
  const installed = await withInstaller(device, proxy => proxy.lookup([app.identifier])).then(
    apps => apps[app.identifier],
    (error: unknown) => {
      ctx.say("install.replace.unchecked", { message: textOf(error) }, "warn")
      return undefined
    },
  )
  if (installed === undefined) return false
  const signature = conflictingSignature(installed, await claimed())
  if (signature === null) return false
  ctx.say("install.replace.found", { name: app.name, signature }, "warn")
  const agreed = await confirm(
    ctx.t("install.replace.title", { name: app.name }), ctx.t("install.replace.message"), ctx.t("install.replace.button"),
  )
  if (!agreed) throw new StepError("install.replace.declined", { name: app.name })
  return true
}

export async function removeInstalled(ctx: InstallTalk, device: AppLink, app: { identifier: string, name: string }): Promise<void> {
  try {
    await withInstaller(device, proxy => proxy.uninstall(app.identifier))
    if (await withInstaller(device, proxy => proxy.isInstalled(app.identifier))) throw new Error("the app is still installed")
  } catch (error) {
    throw new StepError("install.replace.failed", { name: app.name, message: textOf(error) })
  }
  ctx.say("install.replace.removed", { name: app.name })
}

// MARK: - entitlements

/**
 * The differences between what a profile grants and what a signature claims, one line each.
 *
 * A device refusing a signature with `0xe8008016` ("the executable was signed with invalid
 * entitlements") is saying the claims are not authorized by the profile. Both dictionaries have to be
 * in the log to read that, and this is the part of it worth asserting on: the comparison, not the
 * printing.
 */
export function entitlementDifferences(
  granted: Record<string, unknown>,
  claimed: Record<string, unknown>,
): string[] {
  const lines: string[] = []
  for (const key of Object.keys(claimed).sort()) {
    if (!(key in granted)) lines.push(`${key}: claimed but not granted`)
    else if (showEntitlement(granted[key]) !== showEntitlement(claimed[key])) {
      lines.push(`${key}: granted ${showEntitlement(granted[key])} but claimed ${showEntitlement(claimed[key])}`)
    }
  }
  for (const key of Object.keys(granted).sort()) {
    if (!(key in claimed)) lines.push(`${key}: granted and not claimed`)
  }
  return lines
}

/** A value as one short line: entitlements are strings, booleans and short arrays of strings. */
function showEntitlement(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(entry => showEntitlement(entry)).join(", ")}]`
  return typeof value === "string" ? value : JSON.stringify(value) ?? String(value)
}

/** Whether two byte strings are the same length and contents. */
function sameBytes(left: Bytes, right: Bytes): boolean {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false
  }
  return true
}

/**
 * Prints the profile's entitlements next to the ones a bundle is signed with.
 *
 * Both sides go to the log because an install that fails verification reports only that it did: the
 * dictionary is the one fact a person (or the next run) needs and cannot get afterwards.
 */
function reportEntitlements(
  ctx: EngineContext,
  profile: ProvisioningProfile,
  identifier: string,
): void {
  const granted = profile.entitlements
  const claimed = entitlementsFor(profile, identifier)
  const show = (dict: Record<string, unknown>) =>
    JSON.stringify(Object.keys(dict).sort().map(key => [key, showEntitlement(dict[key])]))

  // The identity fields too: the device also refuses a signature whose identifier is not the one the
  // profile names, and "which App ID did the profile come back for" is the first thing to check when
  // the two dictionaries agree.
  ctx.sayRaw(`profile identity: ${JSON.stringify({
    applicationIdentifier: profile.applicationIdentifier,
    identifierPrefix: profile.identifierPrefix,
    teamIdentifier: profile.teamIdentifier,
    uuid: profile.uuid,
    expires: profile.expirationDate?.toISOString() ?? null,
    provisionedDevices: profile.provisionedDevices === null ? null : profile.provisionedDevices.length,
  })}`)
  ctx.sayRaw(`signing as: ${identifier}`)
  ctx.sayRaw(`profile grants ${Object.keys(granted).length}: ${show(granted)}`)
  ctx.sayRaw(`signature claims ${Object.keys(claimed).length}: ${show(claimed)}`)

  const differences = entitlementDifferences(granted, claimed)
  if (differences.length === 0) {
    ctx.say("install.entitlementsAgree", undefined, "ok")
    return
  }
  ctx.say("install.entitlementsDiffer", { count: differences.length }, "warn")
  for (const line of differences) ctx.sayRaw(`  ${line}`, "warn")
}

// MARK: - the reflection

/** The reflected IPv4 alias in a `localDevVPN` state, or "" when there is not one. */
function reflectedAddressOf(state: any): string {
  const pool: string[] = state?.effectiveAddresses?.length
    ? state.effectiveAddresses
    : state?.resolvedAddresses?.length ? state.resolvedAddresses : state?.addresses ?? []
  const v4 = pool.find(address => /^\d+\.\d+\.\d+\.\d+$/.test(address))
  return state?.effectiveStatus === "active" && v4 !== undefined ? v4 : ""
}

/**
 * The self tunnel's state. Its concurrency control refuses a read that raced a change with "read
 * again before saving" — which is literally what one retry does.
 */
async function readLocalDevState(): Promise<any> {
  const vpn: any = (globalThis as any).VPN
  try {
    return await vpn.localDevVPN.getState()
  } catch {
    await new Promise<void>(resolve => { setTimeout(() => resolve(), 600) })
    return vpn.localDevVPN.getState()
  }
}

/** For the places where the state is only worth a log line: no state, no failure. */
async function tryReadLocalDevState(): Promise<any | null> {
  try {
    return await readLocalDevState()
  } catch {
    return null
  }
}

/**
 * Switches the LocalDevVPN intent on, which is one of the two things `openRSDTunnel` asks for (the
 * other is the reflection). It is a switch, not a VPN: it takes no VPN slot from anyone.
 */
async function switchOnIntent(vpn: any, expectedState: unknown): Promise<void> {
  await vpn.localDevVPN.setEnabled(true, { expectedState })
}

/** The same switch where a refusal is not what is wrong — the proxy mode. */
async function trySwitchOnIntent(vpn: any, ctx: EngineContext, expectedState: unknown): Promise<void> {
  try {
    await switchOnIntent(vpn, expectedState)
    ctx.say("reflection.intentOn")
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    ctx.say("reflection.intentFailed", { message }, "warn")
  }
}

/**
 * Waits for an active reflected IPv4 alias and returns it, or null if none comes up.
 *
 * Shared, because the reflection is not something the first gate can settle for the whole run. An
 * owned VPN can be gone by the time the install step dials it — the run that found this is the one
 * where the first gate started the VPN itself: pairing in Settings then worked (it goes over the LAN)
 * and `remoted` at the reflection refused the connection a minute later.
 *
 * `intervalMs` is a parameter so a test can watch the waiting without waiting for it.
 */
async function awaitReflection(ctx: EngineContext, intervalMs = 1500): Promise<string | null> {
  for (let i = 0; i < 20; i++) {
    const state = await readLocalDevState()
    const address = reflectedAddressOf(state)
    if (address.length > 0) {
      // The gates after this one need the address: the tunnel and remoted are reached at the
      // reflection, not at the loopback alias.
      Storage.set("reflection.address", address)
      ctx.say("reflection.activeAt", { address }, "ok")
      return address
    }
    ctx.say("reflection.waiting", { status: state?.effectiveStatus })
    await new Promise<void>(resolve => { setTimeout(() => resolve(), intervalMs) })
  }
  return null
}

const BACKGROUND_REFLECTOR_CLIENT_WAIT_MS = 5_000

/**
 * The address the device is reachable at right now, without bringing up a VPN.
 *
 * A run started by a Shortcut has nobody in front of the app to answer for a VPN, so it uses this:
 * whatever is live is used, and an empty answer means the run fails with a message instead of
 * starting a tunnel behind a shortcut. The built-in reflector is only a socket in this app, so it is
 * started here like everywhere else.
 */
export async function liveReflectionAddress(): Promise<string> {
  const connection = effectiveConnection()
  if (connection.reflector === true) {
    await startReflector()
    await awaitReflectorClient(BACKGROUND_REFLECTOR_CLIENT_WAIT_MS)
    return connection.host
  }
  if (connection.source === "proxyApp") return connection.host
  const local = await readLocalDevState()
  return local === null ? "" : reflectedAddressOf(local)
}

/**
 * The address the device is reached at, brought back up if it has gone.
 *
 * Called by the install step, which is a download and a signature away from the gate that set the
 * reflection up, with the app in the background for the pairing in between. Dialling into an address
 * nothing answers at and reporting "Connection refused" says nothing about why, and the reflection is
 * the cheapest thing to check first. With a proxy tool the address is simply the one the setting
 * names — its reflection is not this app's to read.
 */
const REFLECTOR_CLIENT_WAIT_MS = 30_000

async function reflectorClientReady(ctx: EngineContext): Promise<void> {
  if (await awaitReflectorClient(0)) return
  ctx.say("reflection.reflectorWaiting")
  if (!(await awaitReflectorClient(REFLECTOR_CLIENT_WAIT_MS))) {
    ctx.say("reflection.reflectorNoClient", { seconds: REFLECTOR_CLIENT_WAIT_MS / 1000 }, "warn")
  }
}

export async function reflectionForDevice(ctx: EngineContext, intervalMs = 1500): Promise<string> {
  // With a proxy tool there is nothing for us to bring up: the tool owns the one VPN slot iOS
  // allows, and the address is the one it reflects, which is why it is written down.
  const connection = effectiveConnection()
  if (connection.reflector === true) {
    await startReflector()
    await reflectorClientReady(ctx)
    return connection.host
  }
  if (connection.source === "proxyApp") return connection.host
  const vpn: any = (globalThis as any).VPN

  const local = await readLocalDevState()
  const live = reflectedAddressOf(local)
  if (live.length > 0) return live

  const remembered = (Storage.get<string>("reflection.address") ?? "").trim()
  ctx.say("install.reflectionGone", { status: local?.effectiveStatus ?? "unknown", address: remembered }, "warn")

  const before = await vpn.getState()
  if (!before.active) {
    const started = await vpn.start()
    ctx.say("reflection.vpnStarted", { status: started.status })
  }
  if (!local?.enabled) {
    await switchOnIntent(vpn, local?.expectedState)
    ctx.say("reflection.intentOn")
  }

  const back = await awaitReflection(ctx, intervalMs)
  if (back !== null) return back

  // Still nothing: name what was tried rather than the bare address that failed.
  throw new StepError("install.noReflection")
}

export type InstallTrust = "none" | "appleId" | "developer"

export function installTrustOf(profile: ProvisioningProfile, custom: boolean, platform: AppPlatform): InstallTrust {
  if (platform === "tvOS") return "none"
  if (!custom) return "appleId"
  return profile.provisionedDevices === null || isPersonalTeamProfile(profile) ? "developer" : "none"
}

function holdsRemotePairing(input: Bytes | string): boolean {
  try {
    parsePairingRecord(input)
    return true
  } catch {
    return false
  }
}

export function directFailureOf(reach: DirectReachability): StepError | null {
  if (reach.state === "active") return null
  if (reach.state === "noService") return new StepError("reflection.directRefused")
  if (reach.state === "unknown") return new StepError("reflection.directFailed")
  if (!reach.hasInterface) return new StepError("reflection.directNoInterface")
  return new StepError("reflection.directFailed")
}

export function directReachKey(reach: DirectReachability): TranslationKey {
  return reach.interface === "wifi"
    ? "reflection.directWifi"
    : reach.interface === "hotspot" ? "reflection.directHotspot" : "reflection.directOther"
}

async function lockdownLinkRecord(ctx: EngineContext): Promise<LockdownRecord> {
  const record = loadLockdownRecord()
  if (record === null) throw new StepError("reflection.directNoRecord")
  const reach = await directReachability(record)
  const failure = directFailureOf(reach)
  if (failure !== null) throw failure
  ctx.say(directReachKey(reach))
  return record
}

export type DeviceLinkPlan =
  | { kind: "lockdown"; record: LockdownRecord; label: string }
  | { kind: "rp"; address: string }

export async function deviceLinkPlan(
  ctx: EngineContext, background = false, emptyKey: TranslationKey = "apps.reflectionNeeded",
): Promise<DeviceLinkPlan> {
  const connection = effectiveConnection()
  if (connection.pairing === "lockdown") {
    const record = await lockdownLinkRecord(ctx)
    return { kind: "lockdown", record, label: record.deviceName.length > 0 ? record.deviceName : "iPhone" }
  }
  const address = background ? await liveReflectionAddress() : await reflectionForDevice(ctx)
  if (address.length === 0) throw new StepError(emptyKey)
  return { kind: "rp", address }
}

export function deviceLinkForPlan(plan: DeviceLinkPlan, onStep: (message: string) => void): Promise<DeviceLink> {
  return plan.kind === "lockdown"
    ? openDeviceLink({ direct: plan.record, onStep })
    : openDeviceLink({ address: plan.address, onStep })
}

// MARK: - what the link looks like now

/**
 * The device link as a surface that has to name it can see it.
 *
 * `noService` is the one worth keeping apart from `off`: the packets came back but nothing was
 * listening, which is the reflection working and the device's remote-pairing port not.
 * `connecting` is the built-in reflector freshly started and its client not yet back: after the
 * process was reclaimed the client keeps sending on a session nobody remembers, and only its own
 * rekey brings it back.
 */
export type ReflectionState = "active" | "connecting" | "noService" | "off" | "unknown"

/** How long the address may take to answer before it counts as not answering. */
const PROBE_TIMEOUT_MS = 1500

/**
 * What a probe's outcome means. A refusal is the reflection working with nothing listening at that
 * port; anything else (a timeout, no route) is the packets not coming back at all.
 */
export function reflectionStateOf(probe: TcpProbe): ReflectionState {
  if (probe.open) return "active"
  return probe.code === "ECONNREFUSED" ? "noService" : "off"
}

/** Past this a reflector nobody has shaken hands with is not waiting for a client that is coming. */
export const REFLECTOR_HANDSHAKE_GRACE_MS = 30_000

export function reflectorLinkStateOf(probed: ReflectionState, reflector: ReflectorStatus | null): ReflectionState {
  if (probed !== "off" || reflector === null) return probed
  return reflector.handshakes === 0 && reflector.sinceStartMs < REFLECTOR_HANDSHAKE_GRACE_MS ? "connecting" : "off"
}

/**
 * Whether the device is reachable right now, and if not, how far the traffic got.
 *
 * The address is the one a run would dial: the setting with a proxy tool, and the alias the built-in
 * tunnel reports otherwise. `port` is a seam for tests; it is `REMOTED_PORT` everywhere else.
 */
export async function reflectionState(port = REMOTED_PORT): Promise<ReflectionState> {
  const connection = effectiveConnection()
  if (connection.pairing === "lockdown") {
    return (await directReachability(loadLockdownRecord())).state
  }
  let address = connection.host

  if (connection.reflector === true) {
    try {
      await startReflector()
    } catch {
      return "unknown"
    }
    const probed = reflectionStateOf(await probeTcp(address, port, PROBE_TIMEOUT_MS))
    if (probed !== "off") return probed
    return reflectorLinkStateOf(probed, await reflectorStatus().catch(() => null))
  }

  if (connection.source === "builtIn") {
    const vpn: any = (globalThis as any).VPN
    if (vpn === undefined) return "unknown"
    const local = await tryReadLocalDevState()
    if (local === null) return "unknown"
    // No alias means this app's own tunnel is down, which is the answer on its own.
    const live = reflectedAddressOf(local)
    if (live.length === 0) return "off"
    address = live
  }

  return reflectionStateOf(await probeTcp(address, port, PROBE_TIMEOUT_MS))
}

/**
 * Whether the system path runs over Wi-Fi right now. Null when the system will not say.
 *
 * The device's pairing listener binds to the Wi-Fi interface, so this is the one fact that turns a
 * refused probe into something a person can act on. It is not a switch reading: a Wi-Fi that is on
 * but joined to nothing may still report no Wi-Fi path.
 */
export async function wifiPresent(): Promise<boolean | null> {
  const device: any = (globalThis as any).Device
  if (device === undefined || typeof device.getNetworkState !== "function") return null
  try {
    const state = await device.getNetworkState()
    const interfaces: unknown[] = Array.isArray(state?.interfaces) ? state.interfaces : []
    return interfaces.includes("wifi")
  } catch {
    return null
  }
}

export interface ReflectionSnapshot {
  state: ReflectionState
  /** Null when the system will not say. */
  wifi: boolean | null
  mode: "rp" | "lockdown"
  /** The interface the direct link uses; null outside lockdown mode. */
  direct: DirectInterface
  hasInterface: boolean
  hasRecord: boolean
}

/** The link's state with the one context that explains a refusal. */
export async function reflectionSnapshot(port = REMOTED_PORT): Promise<ReflectionSnapshot> {
  const connection = effectiveConnection()
  if (connection.pairing === "lockdown") {
    const record = loadLockdownRecord()
    const [reach, wifi] = await Promise.all([directReachability(record), wifiPresent()])
    return {
      state: reach.state, wifi, mode: "lockdown", direct: reach.interface,
      hasInterface: reach.hasInterface, hasRecord: record !== null,
    }
  }
  const [state, wifi] = await Promise.all([reflectionState(port), wifiPresent()])
  return { state, wifi, mode: "rp", direct: null, hasInterface: false, hasRecord: true }
}

// MARK: - the gates

/**
 * The reflection must be up before anything can reach the device, so it is the first gate:
 * `openRSDTunnel` documents an active reflected IPv4 alias as a precondition. Which VPN provides the
 * reflection is the one setting this gate reads — see `lib/connection`.
 */
export const reflectionStep: StepDefinition = {
  id: "reflection",
  titleKey: "step.reflection.title",
  summaryKey: "step.reflection.summary",
  run: async ctx => {
    const connection = effectiveConnection()
    if (connection.pairing === "lockdown") {
      await lockdownLinkRecord(ctx)
      return
    }
    const VPN_ANY: any = (globalThis as any).VPN
    const builtIn = builtInReflectionAvailable()

    if (builtIn) {
      const granted = await Script.requestAccess(["vpn", "localDevVPN"] as any)
      const missing = ["vpn", "localDevVPN"].filter(id => !granted.includes(id as any))
      if (missing.length > 0) throw new StepError("reflection.permission", { list: missing.join(", ") })
    }

    if (connection.reflector === true) {
      const started = await startReflector()
      ctx.say("reflection.reflectorAt", { host: started.serverAddress, client: started.clientAddress })
      await reflectorClientReady(ctx)
      return
    }
    if (connection.source === "proxyApp") {
      // Nothing here may touch a VPN: the proxy tool holds the one iOS allows. The state below is
      // read for a warning and for the switch, and neither is worth failing the gate over.
      if (builtIn) {
        const state = await tryReadLocalDevState()
        if (state?.vpnStatus === "connected") ctx.say("reflection.ownVpnUp", undefined, "warn")
        if (state && !state.enabled) await trySwitchOnIntent(VPN_ANY, ctx, state.expectedState)
      }
      ctx.say("reflection.proxyAt", { host: connection.host })
      return
    }

    const before = await VPN_ANY.getState()
    ctx.say("reflection.vpnWas", { status: before.status })
    if (!before.active) {
      const state = await VPN_ANY.start()
      ctx.say("reflection.vpnStarted", { status: state.status })
    }

    const local = await readLocalDevState()
    if (!local.enabled) {
      await switchOnIntent(VPN_ANY, local.expectedState)
      ctx.say("reflection.intentOn")
    }

    // The intent is not the same as the reflection being up; poll for the real thing.
    const address = await awaitReflection(ctx)
    if (address === null) throw new StepError("reflection.failed")
  },
}

function resolveActiveSigner(): ActiveSigner | null {
  const saved = loadActiveSigner()
  if (saved?.kind === "customCert") {
    if (loadCustomCertificates().some(c => c.serial === saved.serial)) return saved
  }
  const email = activeAccount()
  if (email !== null) return { kind: "appleId", email }
  const certs = loadCustomCertificates()
  if (certs.length > 0) return { kind: "customCert", serial: certs[0].serial }
  return null
}

function activeCustomCert(): CustomCertificateRecord | null {
  const signer = resolveActiveSigner()
  if (signer?.kind !== "customCert") return null
  return loadCustomCertificates().find(c => c.serial === signer.serial) ?? null
}

export const signinStep: StepDefinition = {
  id: "signin",
  titleKey: "step.signin.title",
  summaryKey: "step.signin.summary",
  run: async ctx => {
    const custom = activeCustomCert()
    if (custom !== null) {
      ctx.say("settings.customCert.using", { name: custom.name })
      return
    }
    // The account in use, or — on a first run — the one asked for here. A second Apple ID is
    // added in Settings, which is also where the account in use is chosen.
    await signInAs(ctx, activeAccount() ?? await askForAccount(ctx))
  },
}

/** The Apple ID of a first run: asked for once, since everything else is keyed by the address. */
async function askForAccount(ctx: EngineContext): Promise<string> {
  const typed = await ask(ctx, "signin.email.title", "", false)
  const email = (typed ?? "").trim()
  if (email === "") throw new StepError("signin.cancelled")
  return email
}

/**
 * Signs in as `email`: its saved session when that is still good, Apple's password and second
 * factor when it is not. `email` is made the account in use at the end, so an address that never
 * signed in is not left as one.
 *
 * A gate runs this for the account in use; the account picker in Settings runs it for the account
 * being switched to, and a failure there leaves the store exactly as it was.
 */
async function signInAs(ctx: EngineContext, email: string): Promise<void> {
  // The URL bag is needed either way: it also carries the anisette provisioning endpoints. It is
  // the sign-in's first request to Apple and doesn't go through a server, so when it can't be
  // sent at all, no anisette server would help (`isAppleUnreachable`).
  let bag: Record<string, string>
  try {
    bag = await urlBag(ctx)
  } catch (error) {
    if (!isAppleUnreachable(error)) throw error
    throw new StepError("signin.unreachable")
  }
  const start = bag["midStartProvisioning"]
  const finish = bag["midFinishProvisioning"]
  if (start === undefined || finish === undefined) throw new StepError("signin.noProvisioning")
  const provisioning: ProvisioningUrls = { midStartProvisioning: start, midFinishProvisioning: finish }

  /**
   * Uses the stored session for `email`, if there is one that is still good.
   *
   * Nothing is asked here on purpose: the token, the address it belongs to and the anisette
   * identity it was issued to are all already stored, so a sign-in that is still valid is not a
   * question. The token belongs to that identity, so `bringUpAnisette` has to bring the same one
   * back — if its slot is gone the call fails, the session is reported as stale, and the caller
   * falls through to a full sign-in rather than guessing.
   */
  const reuseSession = async (email: string): Promise<boolean> => {
    const saved = loadSession(email)
    if (saved === null || !isSessionUsable(saved)) return false
    ctx.say("signin.reusing", { email })
    try {
      const client = await savedPortal(ctx, email)
      if (client === null) return false
      const teams = await teamsOf(ctx, client)
      ctx.say("signin.verified", { teams: teams.length }, "ok")
      recordSignIn("session", "reused", saved.anisette.server)
      return true
    } catch (error) {
      ctx.say("signin.staleSession", { message: error instanceof Error ? error.message : String(error) }, "warn")
      // 1100, or an HTTP 401, is Apple having forgotten the token: drop it, or every later run
      // pays for the same refusal. 1102 and 2160 are the account refusing outright, which
      // signing in again cannot change either — so that session is kept.
      if (verdictFor(error) === "expired") clearSession(email)
      recordSignIn("session", verdictFor(error) === "expired" ? "expired" : outcomeOf(error), saved.anisette.server)
      return false
    }
  }

  // 1. The saved session: the token, the address it belongs to and the anisette identity it was
  // issued to are all stored, so a sign-in that is still good is not a question.
  if (await reuseSession(email)) {
    rememberAccount(email)
    return
  }

  // 2. Full sign-in. The password lives in this one binding and is cleared before we return
  // — including when something throws.
  let password = await ask(ctx, "signin.password.title", "", true)
  if (password === null) throw new StepError("signin.cancelled")

  try {
    const servers = await loadAnisetteServers(ctx)
    const machine = selectedMachine()
    const candidates = [...new Set([
      ...(await localAnisetteCandidate(ctx)),
      ...anisetteCandidates(loadSession(email)?.anisette.server ?? savedAnisettePick(), servers),
    ])]
    const refusals = new AppleRefusals(servers, machine.platform)
    const askCode = async (prompt: CodePrompt): Promise<string> => {
      if (prompt.ways !== undefined && prompt.ways.length > 0) {
        const entries: { answer: string, label: string }[] = []
        for (const way of prompt.ways) {
          if (!way.callsOnly) {
            entries.push({ answer: `text:${way.id}`, label: ctx.t("signin.code.textTo", { number: way.shown }) })
          }
          entries.push({ answer: `call:${way.id}`, label: ctx.t("signin.code.callTo", { number: way.shown }) })
        }
        const picked = await choose(ctx.t("signin.code.where"), prompt.reason, entries)
        if (picked === null) throw new StepError("signin.cancelled")
        return entries[picked].answer
      }
      if (prompt.attempt > 0) ctx.say("signin.codeRetry", { reason: prompt.reason }, "warn")
      const code = await ask(ctx, "signin.code.title", "", false, prompt.sentTo)
      if (code === null) throw new StepError("signin.cancelled")
      return code.trim()
    }

    // One anisette server at a time: Apple's HTTP 503 refusals go by the device sign-in reports
    // rather than by the server, so a server reporting the other one is still worth trying after
    // two of those (`AppleRefusals`). An attempt that never reached Apple is counted too: one is a
    // blip, two in a row mean something on this phone is blocking it.
    let anisette: AnisetteServer | null = null
    let token: AppToken | null = null
    let lastAnisetteError = ""
    let lastSignInError: unknown = null
    let unreachable = 0

    for (const [index, url] of candidates.entries()) {
      if (refusals.rulesOut(url)) continue

      // The claim that worked through this host last time goes first (BariStore saves the route),
      // and the server itself ignores it when it does not fit.
      let claim: AnisetteClaim = rememberedClaim(url) ?? "advertised"
      let switchedClaim = false
      let server: AnisetteServer
      try {
        server = await connectAnisette(ctx, bag, provisioning, url, machine, "", claim)
      } catch (error) {
        lastAnisetteError = textOf(error)
        ctx.say("signin.anisetteFailed", { server: url, message: lastAnisetteError }, "warn")
        recordSignIn("anisette", outcomeOf(error), url)
        continue
      }
      claim = server.claim

      ctx.say("signin.signingIn")
      // The identity in use is picked once more when the server refuses it as not provisioned with
      // it (-45061): that one is left out and the same server is asked again with another stored
      // identity, or with a new one — how a server that moved to another ADI library is followed.
      for (let pick = 1; ; pick++) {
        try {
          // The 2FA prompt takes no text: Apple's own prompt wording would have gone in the
          // dialog's small print, and the title is what the person is reading anyway.
          token = await signInForDeveloperToken(email, password, askCode, server, bag)
          anisette = server
          saveClaim(url, claim)
          break
        } catch (error) {
          // A cancelled prompt is not the server's fault.
          if (error instanceof StepError) throw error
          recordSignIn("attempt", outcomeOf(error), url)
          if (isStaleAnisette(error) && pick === 1) {
            ctx.say(error instanceof AnisetteNotProvisionedError ? "signin.anisetteRepick" : "signin.anisetteReset",
              { server: url, code: outcomeOf(error) }, "warn")
            recordSignIn("anisette reset", outcomeOf(error), url)
            try {
              await selectIdentity(server, provisioning, new GrandSlam(bag, server).postPlist, undefined, true)
            } catch (resetError) {
              lastAnisetteError = textOf(resetError)
              recordSignIn("anisette", outcomeOf(resetError), url)
              break
            }
            continue
          }
          // What Apple says about the account itself is the same through every server, so the
          // sign-in stops on it rather than spending the rest of the list.
          if (isAccountLocked(error)) throw new StepError("signin.locked")
          if (error instanceof SignInExpiredError) throw new StepError("signin.expired")
          if (error instanceof CodeAttemptsExhaustedError) throw new StepError("signin.codeAttempts")
          if (error instanceof NoCodeError) throw new StepError("signin.noCode")
          if (error instanceof SmsNotSentError) throw new StepError("signin.smsNotSent", { message: error.message })
          if (isUnderageError(error)) throw new StepError("signin.underage")
          if (isEmailUnverifiedError(error)) throw new StepError("signin.emailUnverified")
          if (error instanceof GrandSlamError && isCredentialRejection(error.code)) {
            throw new StepError("signin.rejected", { message: error.message })
          }
          lastSignInError = error
          ctx.say("signin.attemptFailed", { server: url, message: textOf(error) }, "warn")
          if (isAppleRateLimit(error)) throw new StepError("signin.rateLimited")
          if (error instanceof AppleHttpError && error.status === 503) {
            // A 503 is Apple's edge refusing the client claimed, not the server: the same server is
            // asked once more as the other claim, which is what BariStore's two claims are for.
            const other: AnisetteClaim = claim === "advertised" ? "current-mac" : "advertised"
            if (!switchedClaim && server.machine === null && claimFits(server.clientInfo, other)) {
              switchedClaim = true
              try {
                const swapped = await connectAnisette(ctx, bag, provisioning, url, machine, "", other)
                if (swapped.claim === other) {
                  ctx.say("signin.claimSwitch", { server: url })
                  server = swapped
                  claim = other
                  pick = 0
                  continue
                }
              } catch (switchError) {
                lastAnisetteError = textOf(switchError)
                recordSignIn("anisette", outcomeOf(switchError), url)
              }
            }
            refusals.record(url)
            if (refusals.endsSignIn(candidates.slice(index + 1))) {
              throw new StepError("signin.appleRefused", { message: error.message })
            }
          }
          unreachable = isAppleUnreachable(error) ? unreachable + 1 : 0
          if (unreachable >= APPLE_UNREACHABLE_LIMIT) throw new StepError("signin.unreachable")
          break
        }
      }
      if (token !== null) break
    }

    // Nothing got through: Apple's edge turning the client away is what stopped this unless a
    // server was the last word for another reason, and with no server answering at all there
    // was no identity to sign in with.
    if (anisette === null || token === null) {
      if (lastSignInError instanceof AppleHttpError && lastSignInError.status === 503) {
        throw new StepError("signin.appleRefused", { message: lastSignInError.message })
      }
      if (lastSignInError !== null) throw lastSignInError
      throw new StepError("signin.noAnisette", { message: lastAnisetteError })
    }

    const secondsLeft = Math.max(0, token.expiresAt - Math.floor(Date.now() / 1000))
    ctx.say("signin.gotToken", { seconds: secondsLeft }, "ok")
    // The server that worked is the one later sign-ins start with (`AnisetteServer.candidates`).
    saveAnisettePick(anisette.url)
    recordSignIn("sign-in", "ok", anisette.url)

    // Prove the token works before storing it: listTeams is the cheapest authenticated call and
    // it separates "token works" from "token expired" cleanly.
    const identity = {
      server: anisette.url,
      identityKey: anisette.slotKey,
      ...(anisette.machine === null ? {} : { machine: anisette.machine }),
    }
    const client = new PortalClient(anisette, token.token, token.adsid)
    const teams = await client.listTeams()
    if (teams.length === 0) ctx.say("signin.noTeams", undefined, "warn")
    else ctx.say("signin.verified", { teams: teams.length }, "ok")

    saveSession(email, token, identity)
    adoptPortal(ctx, email, client, teams)
    rememberAccount(email)
    ctx.say("signin.saved", undefined, "ok")
  } finally {
    password = ""
  }
}

export const identityStep: StepDefinition = {
  id: "identity",
  titleKey: "step.identity.title",
  summaryKey: "step.identity.summary",
  run: async ctx => {
    if (activeCustomCert() !== null) return
    // The account, not the password: this gate rides the session sign-in left behind, and it runs
    // before pairing because nothing here touches the device.
    const email = activeAccount() ?? ""
    if (email === "") throw new StepError("identity.noAccount")

    const client = await savedPortal(ctx, email)
    if (client === null) throw new StepError("identity.noSession", { email })

    const team = await chooseTeam(ctx.t, await teamsOf(ctx, client))
    ctx.say("identity.team", { name: team.name, teamId: team.teamId })

    // One key per Apple ID, made once. A key generated where one already existed orphans every
    // certificate the account holds, so which of the two happened is said out loud.
    const { key, created } = await loadOrCreateSigningKey(email)
    ctx.say(created ? "identity.keyCreated" : "identity.keyReused", { email })

    const identity = await signingIdentityFor(ctx, client, team.teamId, key)
    ctx.say(
      identity.reused ? "identity.certificateReused" : "identity.certificateIssued",
      { name: certificateLabel(identity.certificate) },
      "ok",
    )

    // What the gates after this one need to know: the team every later call is filed under. The key
    // is already in `Storage` — and the certificate is deliberately not cached here, because it is
    // read back from the portal at the point of use rather than trusted from an earlier run.
    saveTeam(email, team.teamId)
  },
}

/**
 * Holds the script open while a person is in Settings.
 *
 * Everything from here on lives in this script — the advertisement, the listener, the pair-setup
 * exchange — and iOS suspends an app as soon as it goes to the background, which is exactly where
 * this step sends the person. The original app holds a silent-audio assertion for that reason, and
 * the Bonjour API says so as well: publication needs the app in front, which this flow cannot be.
 *
 * Best-effort: no API, or an audio engine that will not start, is reported rather than thrown — a
 * pairing that could still work must not be stopped by the thing meant to protect it.
 */
async function holdOpenWhileInSettings(ctx: EngineContext): Promise<BackgroundHold> {
  const hold = await holdBackground()
  if (hold.held) ctx.say("step.pair.keepAlive", undefined, "ok")
  else if (hold.detail === null) ctx.say("step.pair.keepAliveMissing", undefined, "warn")
  else ctx.say("step.pair.keepAliveFailed", { reason: hold.detail }, "warn")
  return hold
}

/**
 * A promise with a deadline. The timer is armed here, before the race, and never inside a socket
 * callback — one made there is rejected by the runtime.
 */
async function withDeadline<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let handle: number | null = null
  const guard = new Promise<never>((_, reject) => {
    handle = setTimeout(() => reject(new Error(message)), ms)
  })
  try {
    return await Promise.race([work, guard])
  } finally {
    // The first handle is 0, which is falsy: compare against null, never truthiness.
    if (handle !== null) clearTimeout(handle)
  }
}

// MARK: - the pairing file on disk

/**
 * Where the pairing file a person can export lives.
 *
 * `PairStore` keeps the record in `Storage`, which is enough for this script but is not a file a share
 * sheet or another app can read — so it gets written out as one. The original app keeps its copy of
 * the same record in its private store and exports that.
 */
export function pairingFilePath(): string {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new Error("this build has no file access")
  return `${manager.documentsDirectory}/rp_pairing_file.plist`
}

/** Writes `file` where the export reads it from, and returns that path. */
export function writePairingFile(file: PairingFile): string {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new Error("this build has no file access")
  const path = pairingFilePath()
  manager.writeAsStringSync(path, pairingFileToXml(file))
  return path
}

/**
 * Ends the wait for a device, while `pairStep` is in one. Nothing interrupts a device that has already
 * dialled in, which is where the original app's cancel gives up as well.
 */
let stopWaitingForDevice: (() => void) | null = null

export const pairStep: StepDefinition = {
  id: "pair",
  titleKey: "step.pair.title",
  summaryKey: "step.pair.summary",
  async run(ctx) {
    if (effectiveConnection().pairing === "lockdown") {
      if (loadLockdownRecord() === null) throw new StepError("reflection.directNoRecord")
      ctx.say("step.pair.already_paired")
      return
    }
    const store = new PairStore()
    const saved = store.load()
    const udid = (Storage.get<string>("device.udid") ?? "").trim()
    if (!ctx.forcePairing && saved?.deviceAltIrk && udid.length > 0) {
      ctx.say("step.pair.already_paired")
      return
    }

    const createServer = require("node:net").createServer
    ctx.say("step.pair.loading_identity")
    const identity = await store.identity()
    const signingKey = await store.signingKey(identity)

    const server = createServer()
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen({ port: 0, host: "0.0.0.0" }, () => resolve())
    })
    const port: number = (server as any).address().port

    // The device pairs without asking for a code: the handshake says so and the SRP password is the
    // value the protocol fixes for that case. Nothing is shown, so nothing is stored either.
    const pinless = true
    const pin = pinless ? PINLESS_PIN : String(Math.floor(100000 + Math.random() * 900000))

    // From here on the person is in Settings, so the script has to outlive the app going away.
    const held = await holdOpenWhileInSettings(ctx)

    let published: any = null
    let socket: any = null
    let paired = false
    let device = ""

    try {
      ctx.say("step.pair.publishing")
      try {
        published = await publishPairableHost({
          info: { name: "Signet", identifier: identity.identifier, model: "Mac17,7", altIrk: identity.altIrk },
          port,
          includePeerToPeer: true,
        })
        ctx.say("step.pair.published", { port: published.port })
      } catch (e) {
        throw new Error(`Failed to publish pairable host: ${e}`)
      }

      // Before asking anyone to look for it: is the advertisement really on the network? A publish
      // that resolves only means the system took the registration.
      ctx.say("step.pair.browsing")
      const visible = await seesOwnPairableHost(identity.identifier)
      ctx.say(visible ? "step.pair.browseFound" : "step.pair.browseMissing", undefined, visible ? "ok" : "warn")

      const noCard = await ctx.surface?.start(pinless ? "" : pin) ?? null
      if (noCard !== null) ctx.say(noCard.key, { message: noCard.message ?? "" }, "warn")
      if (pinless) ctx.say("step.pair.waiting_device_pinless", { identifier: identity.identifier })
      else ctx.say("step.pair.waiting_device", { identifier: identity.identifier, pin })

      const connected = new Promise<any>((resolve, reject) => {
        // The device dials the advertisement on its own loopback, so the only peer that belongs here
        // is 127.0.0.1. A connection from the network is somebody else's and is dropped unread, which
        // also keeps a stranger from taking the one slot this step waits for.
        const accept = (incoming: any) => {
          const remote = String(incoming?.remoteAddress ?? "")
          if (remote !== "127.0.0.1" && remote !== "::1" && remote !== "::ffff:127.0.0.1") {
            try { incoming?.destroy() } catch { /* already gone */ }
            return
          }
          server.removeListener("connection", accept)
          resolve(incoming)
        }
        server.on("connection", accept)
        server.once("error", reject)
        // What a cancel does: the listener goes, and this wait goes with it.
        server.once("close", () => reject(new StepError("step.pair.cancelled")))
      })
      stopWaitingForDevice = () => { try { server.close() } catch { /* already closed */ } }
      socket = await withDeadline(connected, 90_000, "Device connection timed out after 90s")
      stopWaitingForDevice = null
      ctx.say("step.pair.device_connected")

      // The device is at its prompt now: the moment worth drawing attention to a card the person is
      // not looking at, and the moment the page gets the code to show as well.
      if (pinless) Storage.remove("pair.pin")
      else Storage.set("pair.pin", pin)
      await ctx.surface?.prompt(pinless ? "" : pin)
      ctx.say("step.pair.running_setup")
      const peer = new SocketPeer(socket)
      const host = new PairSetupHost({
        identity,
        signingKey,
        pin,
        pinless,
        onPin: displayedPin => {
          if (pinless) ctx.say("step.pair.pinless_ready")
          else ctx.say("step.pair.pin_displayed", { pin: displayedPin })
        },
        verifyDeviceSignature: true,
      })

      const outcome = await withDeadline(host.run(peer), 90_000, "pair-setup timed out after 90s")

      store.save(outcome.file)
      // The copy a person can hand to SideStore, StikDebug or Feather. Failing to write it is not a
      // failed pairing: `pairingExport` writes it again from the record when one is asked for.
      try {
        writePairingFile(outcome.file)
      } catch (error) {
        ctx.say("step.pair.fileWriteFailed", {
          reason: error instanceof Error ? error.message : String(error),
        }, "warn")
      }
      // The install step registers this device with the team, so the UDID has to outlive the step.
      Storage.set("device.udid", outcome.device.udid)
      device = outcome.device.name.length > 0 ? outcome.device.name : "iPhone"
      Storage.set("device.name", device)
      ctx.say("step.pair.paired", { deviceName: outcome.device.name, udid: outcome.device.udid })
      paired = true
    } finally {
      // Whatever happened, the card goes and nothing is left listening or advertising.
      stopWaitingForDevice = null
      Storage.remove("pair.pin")
      await ctx.surface?.finish(paired, device)
      try { socket?.destroy() } catch {}
      try { published?.stop() } catch {}
      try { server.close() } catch {}
      await held.release()
    }
  },
}

/**
 * What an IPA says about itself: enough to cut an App ID for it and to report what was installed.
 * `guest` marks a LiveContainer build carrying SideStore, whose SideStore asks for the group it was
 * built with, so that one is registered for it.
 */
interface AppInfo {
  identifier: string
  version: string
  name: string
  guest: boolean
  platforms: AppPlatform[]
}

function appInfoFrom(manifest: IpaManifest): AppInfo {
  const identifier = manifest.identifier
  if (identifier === null) throw new StepError("install.noBundleId")
  return {
    identifier,
    version: manifest.version ?? "?",
    name: manifest.name ?? identifier,
    guest: manifest.guestIdentifier === SIDE_STORE_IDENTIFIER,
    platforms: manifest.platforms,
  }
}

function sameApp(a: AppInfo, b: AppInfo): boolean {
  return a.identifier === b.identifier && a.version === b.version && a.name === b.name && a.guest === b.guest
    && a.platforms.join(",") === b.platforms.join(",")
}

function requireIpaPlatform(app: AppInfo, platform: AppPlatform): void {
  if (app.platforms.length > 0 && !app.platforms.includes(platform)) {
    throw new StepError("install.ipaPlatformMismatch", { platforms: app.platforms.join(", ") })
  }
}

function requireProfilePlatform(profile: ProvisioningProfile, platform: AppPlatform): void {
  if (!supportsPlatform(profile, platform)) {
    throw new StepError("install.profilePlatformMismatch", { platforms: profile.platforms.join(", ") })
  }
}

/** The strings in a plist array, with anything else left out. */
function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []
}

/**
 * Whether the SideStore in this bundle imports `Account.sideconf` by itself.
 *
 * A prompting importer only accepts its own encrypted format, so a plaintext hand-over would make it
 * ask for a file password on every launch; that kind gets no file at all, which is what the reference
 * does. Which kind it is cannot be read off the version, so the binary is scanned for the marker.
 */
function sideStoreImportsAccountConfigSilently(appPath: string): boolean {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) return false
  const toBytes = (raw: any): Bytes =>
    raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer)

  // LiveContainer nests SideStore, and the guest's copy is the one that reads the file.
  for (const bundle of [`${appPath}/Frameworks/SideStoreApp.framework`, appPath]) {
    if (!manager.existsSync(`${bundle}/Info.plist`)) continue
    const info = asDict(parsePlist(toBytes(manager.readAsBytesSync(`${bundle}/Info.plist`))))
    const identifier = str(info, "CFBundleIdentifier")
    if (identifier === undefined || !identifier.startsWith(SIDE_STORE_IDENTIFIER)) continue
    const executable = str(info, "CFBundleExecutable")
    if (executable === undefined || !manager.existsSync(`${bundle}/${executable}`)) continue
    return importsAccountConfigSilently(toBytes(manager.readAsBytesSync(`${bundle}/${executable}`)))
  }
  return false
}

const SIDE_STORE_IDENTIFIER = "com.SideStore.SideStore"

/** The group to register for an app installed as `identifier` (`group.<identifier>`, as upstream). */
function appGroupIdentifier(identifier: string, teamId: string, guest: boolean): string {
  return guest ? `group.${SIDE_STORE_IDENTIFIER}.${teamId}` : `group.${identifier}`
}

/**
 * What to write as `ALTAppGroups`, or undefined for an app that does not read the key.
 *
 * Those apps find their group container through it, because a re-signed app is registered under a
 * group its own code was not built with.
 */
function altAppGroupsFor(
  appIdentifier: string, groupIdentifier: string, guest: boolean,
): string[] | undefined {
  const readsTheKey = guest || appIdentifier === SIDE_STORE_IDENTIFIER
    || appIdentifier === "com.rileytestut.AltStore"
  return readsTheKey ? [groupIdentifier] : undefined
}

/**
 * SideStore's newest release, standing in for the question "which app to install".
 *
 * `install.ipaURL` in `Storage` overrides it without a code change. The nightly
 * (`releases/download/nightly/SideStore.ipa`) is the build that reads the split pairing files; this
 * is the build a person without this project gets, and one they have run on iOS 27.
 */
export const DEFAULT_IPA_URL = "https://github.com/SideStore/SideStore/releases/latest/download/SideStore.ipa"

export interface DownloadedIpa {
  path: string
  bytes: number
}

/**
 * Fetches an archive to the temporary directory and says where it landed.
 *
 * The synchronous write is deliberate: `writeAsBytes` returns a promise, and an unawaited one writes
 * nothing at all (see `dev/test-sign.ts`), which would show up much later as an empty archive.
 */
export async function downloadIpa(url: string, ctx: EngineContext, fileName?: string): Promise<DownloadedIpa> {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new StepError("install.noFileManager")

  ctx.say("install.downloading", { url })
  const response: any = await fetch(url, { timeout: 120 })
  if (response.status !== 200) throw new StepError("install.downloadFailed", { status: response.status })

  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length === 0) throw new StepError("install.downloadedEmpty")

  const path = archivePath(fileName ?? url.split("/").pop() ?? "app.ipa")
  manager.writeAsBytesSync(path, bytes)
  return { path, bytes: bytes.length }
}

export function sourceArchiveName(target: SourceTarget): string {
  return `${target.name}-${target.version}`.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 96) + ".ipa"
}

export type ArchiveDownload = (url: string, ctx: EngineContext, fileName?: string) => Promise<DownloadedIpa>

export async function acquireArchive(
  ctx: EngineContext,
  download: ArchiveDownload = downloadIpa,
  chosen: (ctx: EngineContext) => Promise<DownloadedIpa> = fetchChosenBuild,
): Promise<{ ipa: DownloadedIpa, imported: boolean }> {
  const build = ctx.build
  if (build?.source === "import") {
    if (build.ipa === null) throw new StepError("install.importRequired")
    return { ipa: build.ipa, imported: true }
  }
  if (build?.source === "source") {
    const { target } = build
    const ipa = await download(target.url, ctx, sourceArchiveName(target))
    if (target.sha256 !== undefined && fileSha256(ipa.path) !== target.sha256) {
      const manager: any = (globalThis as any).FileManager
      if (manager?.existsSync(ipa.path)) manager.removeSync(ipa.path)
      throw new StepError("install.sourceHashMismatch", { name: target.name, version: target.version })
    }
    return { ipa, imported: false }
  }
  const override = (Storage.get<string>("install.ipaURL") ?? "").trim()
  return { ipa: override.length > 0 ? await download(override, ctx) : await chosen(ctx), imported: false }
}

/**
 * Downloads the chosen build, trying each place the downloader knows until one answers, and returns
 * the file it landed on. A link that has gone is followed by the next *place*, never by another
 * build: the mirror is accepted only under its own hash, and a workflow that ends without a file is
 * reported as there being nothing to install.
 */
async function fetchChosenBuild(ctx: EngineContext): Promise<DownloadedIpa> {
  const choice: BuildChoice = ctx.build !== undefined && "channel" in ctx.build
    ? ctx.build
    : { source: "sideStore", channel: "stable" }
  const search = searchFor(choice.source, choice.channel, choice.version, {
    getJson,
    repoGone,
    log: (key, params) => ctx.say(key, params),
    channelLabel: channel => ctx.t(channelName(channel)),
  })

  let failure: { status: number } | undefined
  for (;;) {
    const candidate = await search.next(failure)
    if (candidate === null) {
      throw new StepError("build.noBuild", {
        name: buildDisplayName(choice.source),
        channel: ctx.t(channelName(choice.channel)),
        repo: repoOf(choice.source),
      })
    }
    try {
      const downloaded = await downloadIpa(candidate.url, ctx)
      if (candidate.sha256 !== undefined) {
        const actual = fileSha256(downloaded.path)
        if (actual !== candidate.sha256) {
          ctx.say("build.mirrorReplaced", {
            asset: candidate.name, url: candidate.url, sha256: candidate.sha256,
          }, "warn")
          throw new StepError("build.mirrorReplaced", {
            asset: candidate.name, url: candidate.url, sha256: candidate.sha256,
          })
        }
      }
      return downloaded
    } catch (error) {
      // Only a link that is not there is worth following: anything else (a refusal, a hash that
      // does not match) is the answer, not a reason to look somewhere else.
      const status = error instanceof StepError ? Number((error.params as any)?.status) : NaN
      if (status !== 404) throw error
      failure = { status }
    }
  }
}

export async function requestMemoryCapabilities(
  ctx: EngineContext,
  client: PortalClient,
  teamId: string,
  appId: AppId,
): Promise<string[]> {
  const ineligible = loadIneligibleCapabilities(teamId)
  const wanted = capabilitiesIn("memory").map(capability => capability.id)
    .filter(id => !ineligible.includes(id))
  const missing = wanted.filter(id => !remoteCapabilityEnabled(appId.features, id))
  if (missing.length === 0) {
    ctx.say("install.memoryAlready", { count: wanted.length })
    return []
  }
  const outcomes = await client.enableCapabilities(teamId, appId.appIdId, missing, appId)
  for (const outcome of outcomes) {
    if (outcome.ok) ctx.say("install.memoryGranted", { name: capabilityName(outcome.capability) }, "ok")
    else ctx.say("install.memoryRefused", { name: capabilityName(outcome.capability), message: outcome.error }, "warn")
  }
  const refusedForMembership = outcomes
    .filter(outcome => !outcome.ok && INELIGIBLE_MEMBERSHIP.test(outcome.error))
    .map(outcome => outcome.capability)
  if (refusedForMembership.length > 0) saveIneligibleCapabilities(teamId, refusedForMembership)
  return outcomes.filter(outcome => outcome.ok).map(outcome => outcome.capability)
}

const INELIGIBLE_MEMBERSHIP = /does not have a program membership that is eligible/i

function withoutResult(error: unknown): unknown {
  if (!(error instanceof StreamInstallError)) return error
  if (error.kind === "cancelled") return new StepError("install.cancelled")
  return error.kind === "unanswered" ? new StepError("install.unanswered") : error
}

function machOTooLarge(error: unknown, appPath: string): unknown {
  if (!(error instanceof MachOTooLargeError)) return error
  return new StepError("install.machOTooLarge", {
    file: error.path.startsWith(`${appPath}/`) ? error.path.slice(appPath.length + 1) : error.path,
    size: megabytes(error.bytes),
  })
}

function countBundles(bundlePath: string, source: BundleSource): number {
  return 1 + source.inspect(bundlePath).nested
    .reduce((sum, relative) => sum + countBundles(`${bundlePath}/${relative}`, source), 0)
}

interface ProvisionRequest {
  email: string
  teamId: string
  udid: string
  deviceName: string
  app: AppInfo
  platform: AppPlatform
  customIdentifier?: string
}

interface Provisioned {
  client: PortalClient
  identifier: string
  group: AppGroup
  granted: string[]
  capabilities: string[]
  profile: ProvisioningProfile
  altAppGroups: string[] | undefined
  key: SigningKey
  jwk: RsaJwk
  identity: SigningIdentity
}

function portalIdentifier(app: AppInfo, teamId: string): string {
  return `${app.identifier}.${teamId}`
}

/**
 * The portal half of an install: register this device, cut an App ID, and take the profile for it.
 * This is the only place in the flow that spends the account's quota. It needs only what the
 * archive calls itself, so it runs while the archive is still being unpacked.
 */
async function provisionApp(ctx: EngineContext, request: ProvisionRequest): Promise<Provisioned> {
  const { email, teamId, udid, deviceName, app, platform, customIdentifier } = request
  const client = await savedPortal(ctx, email)
  if (client === null) throw new StepError("identity.noSession", { email })
  const portalPlatform = platform === "tvOS" ? "tvos" as const : "ios" as const

  const identifier = customIdentifier ?? portalIdentifier(app, teamId)
  const groupIdentifier = appGroupIdentifier(identifier, teamId, app.guest)
  const signing = loadOrCreateSigningKey(email).then(async ({ key, jwk }) =>
    ({ key, jwk, identity: await signingIdentityFor(ctx, client, teamId, key) }))
  signing.catch(() => {})

  const [registration, listing, ensuredGroup] = await Promise.all([
    client.ensureDeviceRegistered(teamId, deviceName, udid, portalPlatform),
    client.listAppIds(teamId),
    client.ensureAppGroup(teamId, app.name, groupIdentifier),
  ])
  ctx.say(registration === "added" ? "install.deviceAdded" : "install.deviceKnown", { udid })
  saveAppIdQuota(email, {
    used: listing.appIds.length,
    total: listing.maxQuantity ?? 10,
    updatedAt: new Date().toISOString(),
  })
  const known = listing.appIds.find(appId => appId.identifier === identifier)
  let appId = known ?? await client.addAppId(teamId, identifier, app.name)
  ctx.say(known === undefined ? "install.appIdAdded" : "install.appIdKnown", { identifier })
  const enabled = ctx.requestMoreMemory === true
    ? await requestMemoryCapabilities(ctx, client, teamId, appId)
    : []
  const capabilities = capabilitiesHeldBy(appId.features, enabled)

  // The App Group, registered and assigned before the profile is cut: a profile only grants
  // `com.apple.security.application-groups` when the App ID may hold one. An app that keeps its
  // data in a group crashes on launch without it.
  const group = ensuredGroup
  ctx.say("install.appGroup", { identifier: group.identifier })
  appId = await client.ensureAppGroupCapability(teamId, appId)
  await client.assignAppGroup(teamId, group, appId.appIdId)
  ctx.say("install.appGroupAssigned", { appId: appId.identifier })

  const reply = await client.downloadTeamProvisioningProfile(teamId, appId.appIdId, portalPlatform)
  const profile = parseProvisioningProfile(reply.encodedProfile)
  requireProfilePlatform(profile, platform)
  ctx.say("install.profile", { name: profile.name ?? reply.filename })
  // The profile is what the app may open, and `ALTAppGroups` has to name one it grants.
  const granted = stringList(profile.entitlements["com.apple.security.application-groups"])
  if (!granted.includes(group.identifier)) {
    ctx.say("install.appGroupNotGranted", {
      identifier: group.identifier, granted: granted.join(", ") || "none",
    }, "warn")
  }
  const altAppGroups = altAppGroupsFor(app.identifier, granted[0] ?? group.identifier, app.guest)
  // What the signature will claim, next to what the profile grants: an install that fails with
  // 0xe8008016 reports only that it failed, and these two dictionaries are the whole diagnosis.
  reportEntitlements(ctx, profile, identifier)
  if (profile.provisionedDevices !== null && !profile.provisionedDevices.includes(udid)) {
    // The profile is the device's own account of who may run this app, so this is worth saying
    // before the device has to say it.
    ctx.say("install.profileWithoutDevice", { udid }, "warn")
  }

  const { key, jwk, identity } = await signing
  ctx.say(identity.reused ? "identity.certificateReused" : "identity.certificateIssued", {
    name: certificateLabel(identity.certificate),
  })
  return { client, identifier, group, granted, capabilities, profile, altAppGroups, key, jwk, identity }
}

/**
 * The last gate: put the signed application on the device.
 *
 * It is the only step that needs everything the others produced — a live reflection, an account with
 * a certificate, a paired device — and the only one that spends Apple's quota. The App ID it cuts
 * is `<the IPA's bundle id>.<team id>`, which is the identifier a sideloaded app is known by and
 * what makes the plugins' identifiers follow it.
 */
interface InstallTracker {
  timeline: InstallTimeline
  report: () => void
}

const INSTALL_TICK_MS = 500

export type TargetKind = "iphone" | "appleTv"

export interface DeviceTarget {
  kind: TargetKind
  platform: AppPlatform
  udid: string
  name: string
  tv: TvRecord | null
}

function resolveDeviceTarget(ctx: EngineContext, directRecord: LockdownRecord | null): DeviceTarget {
  const tvUdid = (ctx.tvUdid ?? "").trim()
  if (tvUdid.length > 0) {
    const tv = new TvRecordStore().get(tvUdid)
    if (tv === null) throw new StepError("install.tvNotPaired", { udid: tvUdid })
    return { kind: "appleTv", platform: "tvOS", udid: tv.udid, name: tv.name, tv }
  }
  const udid = (directRecord !== null ? directRecord.udid : (Storage.get<string>("device.udid") ?? "")).trim()
  if (udid === "") throw new StepError("install.notPaired")
  const name = directRecord !== null
    ? (directRecord.deviceName.trim().length > 0 ? directRecord.deviceName.trim() : "iPhone")
    : (Storage.get<string>("device.name") ?? "iPhone").trim()
  return { kind: "iphone", platform: "iOS", udid, name, tv: null }
}

type InstallLink =
  | { kind: "iphone", link: DeviceLink }
  | { kind: "appleTv", session: Awaited<ReturnType<typeof openTvSession>> }

const TV_LINK_RETRY_MS = 30_000

function waitMs(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function openTvFor(tv: TvRecord, ctx: EngineContext): Promise<Awaited<ReturnType<typeof openTvSession>>> {
  try {
    return await openTvLink(tv, { onStep: message => ctx.sayRaw(message) })
  } catch (error) {
    if (tv.manual && tv.ip === null) throw new StepError("install.tvNotPaired", { udid: tv.udid })
    if (error instanceof TvTunnelPortError) throw new StepError("install.tvTunnelNotFound", { ip: error.ip })
    throw error
  }
}

async function openTvForInstall(tv: TvRecord, ctx: EngineContext): Promise<Awaited<ReturnType<typeof openTvSession>>> {
  try {
    return await openTvFor(tv, ctx)
  } catch (error) {
    if (error instanceof StepError && error.key === "install.tvNotPaired") throw error
    ctx.say("install.tvRetrying", undefined, "warn")
    await waitMs(TV_LINK_RETRY_MS)
    return openTvFor(tv, ctx)
  }
}

function installOutcomeError(error: unknown): unknown {
  return error instanceof InstallUnconfirmedError ? new StepError("install.unanswered") : error
}

async function runInstall(ctx: EngineContext, tracker: InstallTracker): Promise<void> {
    const customInput = ctx.customBundleId
    const customIdentifier = customInput === undefined ? undefined : customInput.trim()
    if (customIdentifier !== undefined && !isValidBundleIdentifier(customIdentifier)) {
      throw new StepError("install.customIdInvalid", { id: customIdentifier })
    }
    // What the steps before this one left behind. Each of these is a fact the person can go and fix.
    // The reflection is re-checked rather than trusted: it is the one of these that can stop being
    // true on its own, and `Connection refused` at the device link is what that looks like.
    const tvRequested = (ctx.tvUdid ?? "").trim().length > 0
    const plan = tvRequested ? null : await deviceLinkPlan(ctx)
    if (plan !== null && plan.kind === "rp") {
      // The device's pairing listener exists only on its Wi-Fi interface. Without Wi-Fi the download
      // and the signature below would be spent before anything could reach the device.
      const link = await reflectionSnapshot()
      if (link.state === "noService" && link.wifi === false) throw new StepError("install.needsWifi")
    }
    const directRecord = plan !== null && plan.kind === "lockdown" ? plan.record : null
    const deviceTarget = resolveDeviceTarget(ctx, directRecord)
    const udid = deviceTarget.udid
    const deviceName = deviceTarget.name
    const platform = deviceTarget.platform
    const tvRecord = deviceTarget.tv
    const customCertRecord = activeCustomCert()
    const customBundle = customCertRecord !== null ? loadCustomCertificateBundle(customCertRecord.serial) : null
    const email = customBundle !== null ? customBundle.record.name : (activeAccount() ?? "")
    if (customBundle === null && email === "") throw new StepError("identity.noAccount")
    const teamId = customBundle !== null ? customBundle.record.teamId : loadTeam(email)
    if (customBundle === null && teamId === "") throw new StepError("install.noTeam")

    tracker.report = () => ctx.progress?.({ phase: "prepare", fraction: tracker.timeline.fraction(), key: "install.phase.prepare" })
    tracker.report()

    // 1. the archive: an imported IPA, a source's app, the URL override, or the chosen build.
    const { ipa: downloaded, imported } = await acquireArchive(ctx)
    const ipaPath = downloaded.path
    ctx.say(imported ? "install.imported" : "install.downloaded", {
      megabytes: (downloaded.bytes / (1024 * 1024)).toFixed(1),
      path: ipaPath,
    })

    const manager: any = (globalThis as any).FileManager
    if (manager === undefined) throw new StepError("install.noFileManager")
    if (!manager.existsSync(ipaPath)) throw new StepError("install.ipaMissing", { path: ipaPath })
    const iconPath = (await extractIpaIcon(ipaPath))?.path ?? null
    const manifest = await readIpaManifest(ipaPath)
    const early = manifest === null ? null : appInfoFrom(manifest)
    if (early !== null) requireIpaPlatform(early, platform)

    // 2. read what needs signing out of the archive, open the device link, and start on the portal,
    // all at once: the portal needs only what the archive calls itself, the device link needs nothing
    // from either, and what signing leaves alone goes up as soon as the device link is there.
    ctx.say("install.unpacking", { path: ipaPath })
    const preparing = prepareBundle(ipaPath, unpackDirectory(), tvRecord !== null ? "tree" : "archive")
    if (plan !== null && plan.kind === "rp") ctx.say("install.connecting", { address: plan.address })
    else if (plan !== null) ctx.say("install.connectingDirect", { name: plan.label })
    else ctx.say("install.connectingTv", { name: deviceName })
    const linking: Promise<InstallLink> = tvRecord !== null
      ? openTvForInstall(tvRecord, ctx).then(session => ({ kind: "appleTv" as const, session }))
      : deviceLinkForPlan(plan!, message => ctx.sayRaw(message)).then(link => ({ kind: "iphone" as const, link }))
    const request = (app: AppInfo): ProvisionRequest => ({ email, teamId, udid, deviceName, app, platform, customIdentifier })
    const provisionCustom = async (app: AppInfo) => {
      requireProfilePlatform(customBundle!.profile, platform)
      return {
      client: null as PortalClient | null,
      identifier: customIdentifier ?? app.identifier,
      group: null as AppGroup | null,
      granted: [] as string[],
      capabilities: [] as string[],
      profile: customBundle!.profile,
      altAppGroups: undefined as string[] | undefined,
      key: keyFromJwk(customBundle!.jwk),
      jwk: customBundle!.jwk,
      identity: {
        certificateDer: customBundle!.certificateDer,
        certificate: {
          serialNumber: customBundle!.record.serial,
          expirationDate: customBundle!.record.expiresAt ? new Date(customBundle!.record.expiresAt) : null,
          machineId: MACHINE_NAME,
        },
      },
      extraChain: customBundle!.chain,
      }
    }
    let provisioning: Promise<{
      client: PortalClient | null
      identifier: string
      group: AppGroup | null
      granted: string[]
      capabilities: string[]
      profile: ProvisioningProfile
      altAppGroups: string[] | undefined
      key: ReturnType<typeof keyFromJwk>
      jwk: RsaJwk
      identity: { certificateDer: Bytes, certificate: { serialNumber: string | null, expirationDate: Date | null, machineId?: string | null } }
      extraChain?: Bytes[]
    }> | null = early === null ? null : (customBundle !== null ? provisionCustom(early) : provisionApp(ctx, request(early)))
    for (const pending of [preparing, linking, provisioning]) pending?.catch(() => {})

    try {
      const prepared = await preparing
      const app = appInfoFrom(readUnpackedManifest(prepared.appPath))
      ctx.say("install.unpacked", { identifier: app.identifier, version: app.version })
      if (early !== null && !sameApp(early, app)) {
        throw new Error(`the archive's Info.plist read as ${early.identifier} ${early.version}, the unpacked one as ${app.identifier} ${app.version}`)
      }
      if (provisioning === null) {
        requireIpaPlatform(app, platform)
        provisioning = customBundle !== null ? provisionCustom(app) : provisionApp(ctx, request(app))
        provisioning.catch(() => {})
      }
      const provisioned = provisioning
      const opened = await linking
      if (opened.kind === "appleTv") {
        try {
          await preflightTvInstall(opened.session)
        } catch (error) {
          throw new StepError("install.tvAfcUnavailable", { message: textOf(error) })
        }
      }
      const appLink: AppLink = opened.kind === "iphone" ? opened.link : { open: serviceName => opened.session.open(serviceName) }
      const target = { identifier: customIdentifier ?? (customBundle !== null ? app.identifier : portalIdentifier(app, teamId)), name: app.name }
      let replaces = await mustReplace(ctx, appLink, target, async () => {
        const { profile, identifier } = await provisioned
        return String(entitlementsFor(profile, identifier)["application-identifier"])
      })
      const meter = new RateMeter()
      let foreground: ForegroundTask | null = { key: "install.phase.portal" }
      let sent = 0
      let planned = 0
      let lastDecile = -1
      const reportTransfer = () => ctx.progress?.(transferProgress(tracker.timeline.fraction(), foreground, sent, planned, meter, ctx.t))
      const measureUpload = (bytes: number, total: number) => {
        tracker.timeline.enter("transfer")
        tracker.timeline.measure(total > 0 ? bytes / total : 0)
      }
      const trailing = (bytes: number, total: number) => {
        measureUpload(bytes, total)
        sent = bytes
        planned = total
        meter.sample(bytes)
        reportTransfer()
        if (total <= 0) return
        const decile = Math.floor((bytes / total) * 10)
        if (decile === lastDecile) return
        lastDecile = decile
        ctx.say("install.progress", { percent: decile * 10, phase: prepared.bundleName })
      }
      let devicePercent: number | null = null
      const reportDevice = () => ctx.progress?.({
        phase: "device",
        fraction: tracker.timeline.fraction(),
        key: "install.phase.device",
        params: { percent: devicePercent ?? 0 },
      })
      const enterDevice = () => {
        tracker.timeline.enter("device")
        tracker.report = reportDevice
      }
      const reportInstall = (progress: InstallProgress) => {
        devicePercent = progress.percent ?? null
        enterDevice()
        tracker.timeline.measure(devicePercent === null ? null : devicePercent / 100)
        reportDevice()
        ctx.say("install.progress", { percent: devicePercent ?? 0, phase: progress.status })
      }
      tracker.timeline.enter("transfer")
      tracker.report = reportTransfer
      reportTransfer()

      // 3. sign it, with the profile the portal cut and the certificate that belongs to the key this
      // account already has. A failure here is the install's own, not the delivery's to retry.
      const sign = async (target: PreparedBundle): Promise<void> => {
        const { identifier, profile, altAppGroups, key, identity, extraChain } = await provisioned
        const chain = [
          ...(extraChain ?? []),
          ...profile.developerCertificates.filter(certificate => !sameBytes(certificate, identity.certificateDer)),
        ]
        ctx.say("install.certificateChain", { count: chain.length, team: profile.teamIdentifier ?? "none" })
        const bundleTotal = countBundles(target.appPath, target.source)
        let bundlesSigned = 0
        const reportSigning = () => {
          foreground = { key: "install.phase.sign", params: { done: bundlesSigned, total: bundleTotal } }
          reportTransfer()
        }
        reportSigning()
        await yieldToRuntime()
        const signed = await signBundle(target.appPath, {
          profile,
          certificate: identity.certificateDer,
          // The profile carries the chain the device checks the signature against — this one has the
          // developer certificate and the WWDR intermediate — and the reference signer puts the whole
          // thing in the CMS; here they are the candidates it builds that chain from, Apple's own CAs
          // included. Ours used to carry the leaf alone.
          chain,
          privateKey: key,
          identifier,
          altAppGroups,
          source: target.source,
          onBundle: async (path, bundleIdentifier) => {
            ctx.say("install.signedBundle", {
              path: path.slice(target.appPath.length + 1) || target.bundleName,
              identifier: bundleIdentifier,
            })
            bundlesSigned = Math.min(bundleTotal, bundlesSigned + 1)
            reportSigning()
            await yieldToRuntime()
          },
        }).catch((error: unknown) => { throw machOTooLarge(error, target.appPath) })
        ctx.say("install.signed", { bundles: bundleTotal, libraries: signed.libraries.length })
        if (replaces) {
          await removeInstalled(ctx, appLink, { identifier, name: app.name })
          replaces = false
        }
        foreground = null
        meter.restart()
        reportTransfer()
      }

      // 4. Hand it over, as one IPA or as a folder, whichever the device unpacks sooner.
      const deliveredAt = Date.now()
      let delivered: { appPath: string, bundleName: string, files: number }
      if (opened.kind === "appleTv") {
        await sign(prepared)
        const uploaded = await installAppOnTv(opened.session, prepared.appPath, prepared.bundleName, target.identifier, {
          onUpload: progress => trailing(progress.bytes, progress.total),
          onInstall: reportInstall,
        }).catch((error: unknown) => { throw installOutcomeError(error) })
        delivered = { appPath: prepared.appPath, bundleName: prepared.bundleName, files: uploaded.files }
      } else {
        delivered = await deliverApp(ipaPath, prepared, opened.link, {
          unpackDirectory: unpackDirectory(),
          glue: archivePath(`glue-${Date.now()}.bin`),
          icon: iconPath === null ? undefined : placeholderIcon(iconPath) ?? undefined,
          handlers: {
            sign,
            onAttempt: (kind, shape) => {
              sent = 0
              planned = 0
              lastDecile = -1
              meter.restart()
              ctx.say(DELIVERY_KIND[kind], { files: shape.files, megabytes: (shape.bytes / (1024 * 1024)).toFixed(1) })
            },
            onRetry: (next, error) => {
              foreground = null
              ctx.say(DELIVERY_RETRY[next], { message: textOf(error) }, "warn")
            },
            onUpload: trailing,
            onInstall: reportInstall,
            onStage: (stage: DeliveryStage) => {
              ctx.say(DELIVERY_STAGE[stage], { seconds: ((Date.now() - deliveredAt) / 1000).toFixed(1) })
              if (stage === "installStarted") {
                foreground = null
                enterDevice()
                reportDevice()
                return
              }
              foreground = { key: "install.phase.staging" }
              reportTransfer()
            },
            onPause: paused => {
              ctx.say(paused ? "install.paused" : "install.resumed")
              if (tracker.timeline.phase !== "transfer") return
              foreground = paused ? { key: "install.phase.paused" } : null
              meter.restart()
              reportTransfer()
            },
          },
        }).catch((error: unknown) => {
          const ready = withoutResult(error)
          throw installOutcomeError(ready)
        })
      }
      const { client, identifier, group, granted, capabilities, profile, jwk, identity } = await provisioned
      const guest = app.guest
      // What the archives this step hands over are protected with: AltStore-family apps expect the
      // certificate's machine id, and the file carries whatever this is either way.
      const certificatePassword = identity.certificate.machineId ?? MACHINE_NAME
      ctx.say("install.installed", { bundle: delivered.bundleName, files: delivered.files })

      // What the Apps page will list: the App ID it was signed as, the profile's seven days, and the
      // group that App ID holds. Nothing reads the device for that — this is the record.
      const installFacts: InstallFacts = {
        identifier,
        name: app.name,
        version: app.version,
        appGroup: group !== null && granted.includes(group.identifier) ? group.identifier : null,
        teamId,
        account: email,
        profile,
        // What a refresh asks Apple about: the signature carries this certificate, and its expiry
        // tells "revoked" apart from "expired" once the serial is no longer in the listing.
        certificateSerial: identity.certificate.serialNumber,
        certificateExpiresAt: identity.certificate.expirationDate,
        signerKind: customBundle !== null ? "customCert" : "appleId",
        capabilities,
      }
      if (opened.kind === "iphone") rememberInstalled(recordOfInstall(installFacts))
      else new TvInstalledStore().remember(tvRecordOfInstall(udid, installFacts))

      // The certificate hand-off only helps a SideStore that imports it by itself; the prompting
      // kind would ask for a file password on every launch instead, so it gets nothing.
      if (opened.kind === "iphone") {
        const importsSideconfSilently = sideStoreImportsAccountConfigSilently(delivered.appPath)
        await seedPairing(opened.link, identifier, app.name, ctx, udid, {
          email,
          jwk,
          certificateDer: identity.certificateDer,
          password: certificatePassword,
          anisette: client?.anisette.identity ?? null,
          importsSideconfSilently,
        }, guest, directRecord !== null ? lockdownRecordXml() : null)
      }

      // What the finished run's popup names, which outlives this line.
      Storage.set("install.name", app.name)
      Storage.set("install.version", app.version)
      const trust = installTrustOf(profile, customBundle !== null, platform)
      Storage.set("install.trust", trust)
      // LiveContainer keeps its certificate where nothing but itself can write, so it is handed over
      // afterwards instead: the popup that ends the run carries the URL its scheme takes.
      if (isLiveContainer(app.identifier)) {
        const p12 = buildPkcs12({
          certificateDer: identity.certificateDer,
          jwk,
          password: certificatePassword,
        })
        Storage.set(CERTIFICATE_KEY, certificatePushURL(p12, certificatePassword))
        ctx.say("install.certificateReady", { app: app.name })
      } else {
        Storage.remove(CERTIFICATE_KEY)
      }
      ctx.say("install.done", { name: app.name, version: app.version }, "ok")
      // The original app's own guide ends here, and it is not decoration: iOS opens no
      // development-signed app until its certificate is trusted.
      if (trust !== "none") {
        ctx.say(trust === "developer" ? "install.trustDeveloper" : "install.trust", { name: app.name }, "warn")
      }
    } finally {
      const settled = await Promise.allSettled([preparing, linking, provisioning])
      const opened = settled[1]
      if (opened.status === "fulfilled") {
        if (opened.value.kind === "iphone") await opened.value.link.close()
        else await opened.value.session.close()
      }
      removeUnpackedDirectory()
    }
}

/**
 * The last gate, held open while the person is somewhere else.
 *
 * An install is a minute of sockets and files after a few seconds of network, and a script that is
 * not kept alive has its timers and socket callbacks stopped the moment another app is in front —
 * which reads as an install that stalled until the person came back. The card that shows it from
 * out there is drawn by the shell (`lib/ui/install-card.ts`).
 */
export const installStep: StepDefinition = {
  id: "install",
  titleKey: "step.install.title",
  summaryKey: "step.install.summary",
  async run(ctx) {
    const { release } = await holdBackground()
    const tracker: InstallTracker = { timeline: new InstallTimeline(), report: () => {} }
    const ticker = setInterval(() => tracker.report(), INSTALL_TICK_MS)
    try {
      await runInstall(ctx, tracker)
    } finally {
      clearInterval(ticker)
      await release()
    }
  },
}

/** What the account hand-off needs, all of it produced earlier in the step. */
interface SeedAccount {
  email: string
  jwk: RsaJwk
  certificateDer: Bytes
  /** The archive's password, which the file carries for the app that imports it. */
  password: string
  anisette: AnisetteIdentity | null
  /** False for a SideStore whose importer asks for a password: it gets no file. */
  importsSideconfSilently: boolean
}

/**
 * Writes this device's pairing file into the app that was just installed.
 *
 * The bundle id is the one the app was signed and installed as, and a vend for anything else comes
 * back as `ApplicationLookupFailed` from the device.
 */
async function seedPairing(
  device: DeviceLink,
  bundleId: string,
  displayName: string,
  ctx: EngineContext,
  udid: string,
  account: SeedAccount,
  /** Whether the bundle carries SideStore as its guest. It is the guest that reads both files. */
  carriesGuest: boolean,
  lockdownXml: string | null,
): Promise<void> {
  const target = pairingTargetFor(displayName, bundleId)
  if (target === null) {
    ctx.say("install.pairingNoTarget", { app: displayName })
    return
  }
  // LiveContainer alone asks for neither file: nothing in it reads a pairing file, and the account
  // config is for the SideStore guest it does not carry.
  if (target.sideStoreHome === "liveContainer" && !carriesGuest) {
    ctx.say("install.pairingStandalone", { app: displayName })
    return
  }
  if (target.sideStoreHome !== null && !account.importsSideconfSilently) {
    ctx.say("install.accountPromptingImporter", { app: displayName }, "warn")
  }

  const file = new PairStore().load()
  const xml = handoffRecord(target, lockdownXml, file === null ? null : pairingFileToXml(file))
  if (xml === null) {
    if (lockdownXml === null) throw new StepError("install.pairingMissing")
    ctx.say("install.pairingNeedsRemote", { app: target.name }, "warn")
    return
  }

  const accountFile = accountFileFor(target, account)
  ctx.say("install.pairingWriting", { app: target.name, path: target.relativePath })
  let seeded: SeedOutcome
  try {
    seeded = await seedPairingFile({
      link: device,
      bundleId,
      target,
      xml,
      udid,
      ...(accountFile?.kind === "ready" ? { accountFile } : {}),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new StepError("install.pairingFailed", { app: target.name, reason })
  }
  ctx.say("install.pairingWritten", { app: target.name, bytes: seeded.bytes })

  if (target.sideStoreHome !== null && seeded.activeProtocol !== null) {
    ctx.say("install.pairingSettings", {
      app: target.name,
      protocol: seeded.activeProtocol,
      files: seeded.files.length,
      preferences: preferencesPath(target.sideStoreHome, bundleId),
    })
    // The app reads these settings as it is installed, so one that has already run picks them up on
    // its next reinstall or after a restart.
    ctx.say("install.pairingSettingsNote", { app: target.name })
  }
  if (seeded.missingLockdownKeys.length > 0) {
    ctx.say("install.pairingLockdownIncomplete", { keys: seeded.missingLockdownKeys.join(", ") }, "warn")
  }
  if (seeded.error !== null) {
    ctx.say("install.pairingNewerFormatFailed", { app: target.name, reason: seeded.error }, "warn")
  }

  // The certificate hand-off, last, as the original does it: without it SideStore revokes the
  // certificate that signed it and makes its own on first sign-in.
  if (accountFile === null) return
  if (accountFile.kind === "noIdentity") {
    ctx.say("install.accountNoIdentity", { app: target.name }, "warn")
    return
  }
  const reason = accountFile.kind === "failed" ? accountFile.reason : seeded.accountError
  if (accountFile.kind === "failed" || reason !== null) {
    ctx.say("install.accountFailed", { app: target.name, reason: reason ?? "" }, "warn")
    return
  }
  ctx.say("install.accountWritten", { app: target.name, path: accountFile.relativePath, bytes: accountFile.data.length })
}

type AccountFile =
  | { kind: "ready", relativePath: string, data: Bytes }
  | { kind: "noIdentity" }
  | { kind: "failed", reason: string }

function accountFileFor(target: PairingTarget, account: SeedAccount): AccountFile | null {
  if (target.sideStoreHome === null || account.anisette === null || !account.importsSideconfSilently) return null
  if (account.anisette.adiPb.length === 0) return { kind: "noIdentity" }
  try {
    return {
      kind: "ready",
      relativePath: `${documentsPrefix(target.sideStoreHome)}${SIDECONF_FILE_NAME}`,
      data: sideconfBytes({
        email: account.email,
        certificateDer: account.certificateDer,
        jwk: account.jwk,
        password: account.password,
        anisetteIdentifier: account.anisette.identifier,
        anisetteAdiBlob: account.anisette.adiPb,
      }),
    }
  } catch (error) {
    return { kind: "failed", reason: error instanceof Error ? error.message : String(error) }
  }
}

export const defaultSteps: StepDefinition[] = [
  reflectionStep, signinStep, identityStep, pairStep, installStep,
]

export function createEngine(options: EngineOptions = {}): Engine {
  const engine = new Engine(defaultSteps, options)
  engine.say("log.started")
  return engine
}
