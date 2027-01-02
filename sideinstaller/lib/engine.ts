// Orchestration: the ordered gates of the install flow, a log bus, and the one place the UI
// talks to. Steps carry translation KEYS, never literals, and the translate function is
// injected — so this module has no opinion about language and stays testable on its own.
//
// A step with no `run` is not a failure: it reports `blocked` with a reason, so a gate that
// is not wired up yet never looks like it succeeded.
import { Script } from "scripting"
import type { TranslationKey } from "./i18n"
import type { AppId, AppIdListing, DeveloperCertificate, DevicePlatform, PortalClient, Team } from "./apple"
import type { RefreshAccount } from "./auth-work"
import {
  activeAccount, dropAccount, forgetTeam, loadAccounts, loadAppIdQuota, loadTeam, needsSignIn, saveAppIdQuota,
  verdictFor, type AppIdQuota,
} from "./account-state"
import { PortalError } from "./apple-errors"
import { localAnisetteIsRunning, stopLocalAnisette } from "./anisette-lifecycle"
import { ask, confirm } from "./engine-prompts"
import type { AccountKey, ProfileStore } from "./refresh"
import { summarizeRefresh, type RefreshSummary } from "./refresh-summary"
import type { ExpiryReminders } from "./reminders"
import type { ParsedPkcs12 } from "./sign"
import { isPersonalTeamProfile, type ProvisioningProfile } from "./profiles"
import {
  loadActiveSigner, loadCustomCertificates, removeCustomCertificate,
  saveActiveSigner, saveImportedCertificate,
  type ActiveSigner, type CustomCertificateRecord, type ImportCustomCertificateResult,
} from "./cert-state"
import {
  InstallTimeline, type StepProgress,
} from "./progress"
import {
  conflictingSignature, deviceAppFrom, deviceStateOf, installedRecords, isSignedElsewhere, forgetInstalled, loadRefreshScope,
  missingRecords, refreshableOnDevice, saveRefreshScope, splitApplicationIdentifier,
  updateCertificateStatus, updateDeviceStates, updateInstalledDates, updateRefreshFailure,
  type DeviceApp, type DeviceFacts, type DeviceProfile, type DeviceState,
  type CertificateStatus, type InstalledRecord, type RefreshScope,
} from "./apps"
import type { DeviceLink, InstallationProxy, MisagentClient } from "./rsd"
import { REMOTED_PORT, probeTcp, type TcpProbe } from "./link-probe"
import type { TvDeviceFacts, TvSession } from "./atv"
import { TvInstalledStore, TvRecordStore, type TvInstalledRecord, type TvRecord } from "./tv-state"
import { TvLinkCancelledError, tvLinkFailure } from "./tv-errors"
import {
  PairStore, pairingFileToXml, parsePairingRecord, exportPairingRecord,
  type HostIdentity, type PairingFile, type PairingExportFormat,
} from "./pair-state"
import { builtInReflectionAvailable, effectiveConnection, loadConnectionSettings, saveConnectionSettings, type PairingMode } from "./connection"
import { requestReflectionAccess } from "./permissions"
import {
  clearLockdownRecord, exportLockdownRecord, loadLockdownRecord, saveLockdownRecord,
  type LockdownExportFormat, type LockdownRecord,
} from "./lockdown-state"
import type { DirectInterface, DirectReachability } from "./direct"
import { CERTIFICATE_KEY } from "./livecontainer"
import type { JitRunOptions } from "./jit-work"
import { RunCache } from "./run-cache"
import type { PresignedDevice } from "./presigned"
import { holdBackground, type AppPlatform, type BackgroundHold, type Bytes } from "./util"
import {
  DEFAULT_BUILD, displayName as buildDisplayName,
  type BuildChoice,
} from "./builds"
import { StepError, textOf } from "./step-error"
import type { ArchiveDownload } from "./install-archive"
import type { InstallServices, InstallTracker } from "./install-shared"
import type {
  DeviceLinkPlan, DeviceTarget, DownloadedIpa, EngineContext, InstallDevicePlan, InstallLink, InstallTrust,
  LogLevel, PairingCardProblem, PairingCodeSurface, PresignedImport, RefreshJob, RefreshState, SourceTarget,
  TargetKind, Translate,
} from "./engine-contracts"

export { isStaleAnisette } from "./apple-errors"
export { StepError } from "./step-error"
export { sourceArchiveName } from "./archive-name"
export { entitlementDifferences } from "./entitlement-diff"
export type { ArchiveDownload } from "./install-archive"
export type {
  DeviceLinkPlan, DeviceTarget, DownloadedIpa, EngineContext, InstallDevicePlan, InstallLink, InstallTrust,
  LogLevel, PairingCardProblem, PairingCodeSurface, PresignedImport, RefreshJob, RefreshState, SourceTarget,
  TargetKind, Translate,
} from "./engine-contracts"

export type StepId = string
export type StepState = "pending" | "running" | "done" | "failed" | "blocked" | "skipped"

export interface LogLine {
  at: Date
  level: LogLevel
  text: string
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

const MORE_MEMORY_KEY = "install.moreMemory"
const CUSTOM_BUNDLE_KEY = "install.customBundleId"
const TV_TARGET_KEY = "atv.target"

/** Used when no translator is injected: the key itself, which is what tests assert on. */
const passthrough: Translate = key => key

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

interface RefreshPort {
  udid: string | null
  name: string
  platform: DevicePlatform
  onlyLocalProfiles: boolean
  apps: DeviceApp[]
  withProfiles<T>(use: (store: ProfileStore) => Promise<T>): Promise<T>
  markForeign(identifier: string): void
  markCertificate(identifier: string, status: CertificateStatus): void
  markRenewed(record: InstalledRecord, profile: ProvisioningProfile): void
}

class Stopwatch {
  private last = Date.now()

  lap(): string {
    const now = Date.now()
    const seconds = ((now - this.last) / 1000).toFixed(1)
    this.last = now
    return seconds
  }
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

type RefreshModule = typeof import("./refresh")
type TvModule = typeof import("./atv")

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
  private accountFailure: string | null = null

  // What to install. Read from `Storage` on first use rather than here: this module is imported
  // before `Script.requestAccess` has settled, and until it has, `Storage` hands out an empty store.
  private tvTargetLoaded = false
  private tvTarget: string | null = null
  private importChosen = false
  private importedIpa: DownloadedIpa | null = null
  private presignedImport: PresignedImport | null = null
  private target: SourceTarget | null = null
  private plannedSteps: StepDefinition[] | null = null

  constructor(steps: StepDefinition[], options: EngineOptions = {}) {
    this.allSteps = steps
    this.t = options.t ?? passthrough
    this.directory = options.directory ?? Script.directory
    this.surface = options.surface ?? null
    this.reminders = options.reminders ?? null
    this.openPortal = options.openPortal ?? (email => openSavedSession(email, this.sayFor))
    for (const step of steps) this.state.set(step.id, "pending")
  }

  get steps(): StepDefinition[] {
    return this.plannedSteps ?? this.derivedSteps()
  }

  private derivedSteps(): StepDefinition[] {
    const unneeded = new Set<StepId>([
      ...(this.tvTargetUdid === null ? [] : ["reflection", "pair"]),
      ...(this.presigned === null ? [] : ["signin", "identity"]),
    ])
    return unneeded.size === 0 ? this.allSteps : this.allSteps.filter(step => !unneeded.has(step.id))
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
    if (this.importChosen) return this.importedName ?? this.t("install.import")
    return buildDisplayName(DEFAULT_BUILD.source)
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
    return this.allSteps.some(s => this.stateOf(s.id) === "running")
  }

  get inRun(): boolean {
    return this.batch > 0 || this.isRunning
  }

  get inRunAll(): boolean {
    return this.batch > 0
  }

  // MARK: what to install

  get isImportChosen(): boolean {
    return this.importChosen
  }

  get sourceTarget(): SourceTarget | null {
    return this.target
  }

  setSourceTarget(target: SourceTarget) {
    if (this.target === target) return
    this.target = target
    this.importChosen = false
    this.plannedSteps = null
    if (this.stateOf("install") !== "pending") this.reset("install")
    this.notify()
  }

  chooseImport() {
    if (this.importChosen) return
    this.target = null
    this.importChosen = true
    this.plannedSteps = null
    if (this.stateOf("install") !== "pending") this.reset("install")
    this.notify()
  }

  get importedFileName(): string | null {
    return this.importChosen ? this.importedName : null
  }

  get importedIcon(): string | null {
    return this.importChosen ? this.importedIconPath : null
  }

  /** Set while the imported IPA is the one to install and is to go on as it is. */
  get presigned(): PresignedImport | null {
    return this.importChosen ? this.presignedImport : null
  }

  /** The device an install would go to, as far as this app knows it before connecting. */
  get installDevice(): PresignedDevice {
    const tv = this.tvTargetUdid
    return tv !== null ? { udid: tv, platform: "tvOS" } : { udid: this.pairedDevice?.udid ?? "", platform: "iOS" }
  }

  setImportedIpa(ipa: DownloadedIpa, name: string, iconPath: string | null = null, presigned: PresignedImport | null = null) {
    const previous = this.importedIpa?.path
    this.importedIpa = ipa
    this.presignedImport = presigned
    this.importedName = name
    this.importedIconPath = iconPath
    this.plannedSteps = null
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
    this.presignedImport = null
    if (path === undefined) return
    try {
      if (FileManager.existsSync(path)) FileManager.removeSync(path)
    } catch (error) {
      this.sayRaw(error instanceof Error ? error.message : String(error), "warn")
    }
  }

  private importedName: string | null = null
  private importedIconPath: string | null = null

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
    this.plannedSteps = null
    if (this.stateOf("install") !== "pending") this.reset("install")
    this.notify()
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

  accountNeedsSignIn(email: string): boolean {
    return needsSignIn(email)
  }

  get signInFailure(): string | null {
    return this.accountFailure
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
    this.accountFailure = null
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
      const ctx: EngineContext = this.context()
      const { signInAs } = await import("./auth-work")
      await signInAs(ctx, address)
    } catch (error) {
      const message = this.describe(error)
      if (!(error instanceof StepError && error.key === "signin.cancelled")) this.accountFailure = message
      this.say("settings.account.failed", { email: address, message }, "error")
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
    this.accountFailure = null
    if (this.isRunning || this.accountSignIn) {
      this.say("log.busy", undefined, "warn")
      return
    }
    const typed = await ask(this.context(), "settings.account.add", "", false)
    const email = (typed ?? "").trim()
    if (email === "") return
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) {
      this.accountFailure = this.t("settings.account.add.invalid", { email })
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

  private readonly uninstalls: Map<string | null, string> = new Map()

  isUninstalling(device: string | null, identifier: string): boolean {
    return this.uninstalls.get(device) === identifier
  }

  get installBlocked(): boolean {
    return this.uninstalls.has(this.tvTargetUdid)
  }

  get hasUninstalls(): boolean {
    return this.uninstalls.size > 0
  }

  canUninstall(device: string | null, identifier: string): boolean {
    return !this.uninstalls.has(device) && !this.checkingDevice
      && !(this.inRun && this.tvTargetUdid === device)
      && !(device === null && (this.jitTarget === identifier || this.addOnTarget === identifier))
      && !(this.refreshing && this.jobs.some((job: RefreshJob) => job.device === device && job.bundleId === identifier))
  }

  private async withUninstall(device: string | null, record: Pick<InstalledRecord, "identifier" | "name">, work: () => Promise<void>): Promise<void> {
    if (!this.canUninstall(device, record.identifier)) {
      this.say("log.busy", undefined, "warn")
      throw new Error(this.t("log.busy"))
    }
    this.uninstalls.set(device, record.identifier)
    try {
      this.notify()
      await work()
      this.jobs = this.jobs.filter((job: RefreshJob) => job.device !== device || job.bundleId !== record.identifier)
      this.say("apps.removed", { name: record.name }, "ok")
      await this.syncReminders()
    } catch (error) {
      const message: string = this.describe(error)
      this.sayRaw(`${record.name}: ${message}`, "error")
      throw new Error(message)
    } finally {
      this.uninstalls.delete(device)
      this.notify()
    }
  }

  async uninstallInstalledApp(identifier: string): Promise<void> {
    const record: InstalledRecord | undefined = this.installedApps.find((candidate: InstalledRecord) => candidate.identifier === identifier)
    if (record === undefined) return
    await this.withUninstall(null, record, async () => {
      const plan = await deviceLinkPlan(this.context())
      const device = await deviceLinkForPlan(plan, message => this.sayRaw(message))
      try {
        await uninstallAppOnDevice(device, identifier)
      } finally {
        await device.close().catch(() => {})
      }
      forgetInstalled(identifier)
    })
  }

  async uninstallTvApp(tvUdid: string, identifier: string): Promise<void> {
    const store = new TvInstalledStore()
    const record = store.list(tvUdid).find(candidate => candidate.identifier === identifier)
    if (record === undefined) return
    await this.withUninstall(tvUdid, record, async () => {
      const tv = new TvRecordStore().get(tvUdid)
      if (tv === null) throw new StepError("install.tvNotPaired", { udid: tvUdid })
      const atv: TvModule = await import("./atv")
      const session: TvSession = await openTvFor(tv, this.context(), atv)
      try {
        await atv.uninstallFromTv(session, identifier)
      } finally {
        await session.close().catch(() => {})
      }
      store.forget(tvUdid, identifier)
    })
  }

  private forgetMissing(apps: DeviceApp[], records: InstalledRecord[] = this.installedApps): void {
    const gone = missingRecords(records.filter((record: InstalledRecord) => !this.isUninstalling(null, record.identifier)), apps)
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

  canEnableJIT(identifier: string): boolean {
    return this.jitTarget === null && this.addOnTarget === null && !this.isUninstalling(null, identifier)
  }

  private addOnTarget: string | null = null

  get installingJitAddOn(): string | null {
    return this.addOnTarget
  }

  canInstallJitAddOn(identifier: string): boolean {
    return this.canEnableJIT(identifier) && !this.isRunning && !this.refreshing && !this.checkingDevice
  }

  async installJitAddOn(identifier: string): Promise<void> {
    const record: InstalledRecord | undefined = this.installedApps.find(candidate => candidate.identifier === identifier)
    if (record === undefined) return
    if (!this.canInstallJitAddOn(identifier)) {
      this.say("log.busy", undefined, "warn")
      throw new Error(this.t("log.busy"))
    }
    this.addOnTarget = identifier
    this.say("jitAddOn.installing")
    this.notify()
    try {
      const addOn = await import("./jit-addon")
      const plan = await deviceLinkPlan(this.context())
      const device = await deviceLinkForPlan(plan, message => this.sayRaw(message))
      try {
        await addOn.installJitAddOn(device, record, `${this.directory}/${addOn.JIT_ADD_ON_SOURCE}`)
      } finally {
        await device.close().catch(() => {})
      }
      this.say("jitAddOn.installed", { name: record.name }, "ok")
    } catch (error) {
      const message: string = this.describe(error)
      this.sayRaw(`${record.name}: ${message}`, "error")
      throw new Error(message)
    } finally {
      this.addOnTarget = null
      this.notify()
    }
  }

  /**
   * Attaches a debugger to an app and answers its requests for executable regions.
   *
   * The app is launched stopped, so an app the device refuses to start is the first thing that can
   * fail — before anything is attached or prepared.
   */
  async enableJIT(identifier: string, options: JitRunOptions = {}): Promise<void> {
    const record = this.installedApps.find(candidate => candidate.identifier === identifier)
    if (record === undefined || !this.canEnableJIT(identifier)) return

    this.jitTarget = identifier
    this.jitFailures.delete(identifier)
    this.notify()
    this.say("apps.jitBegin", { name: record.name })

    // Launching the app puts this one in the background, and a background script stops running:
    // the debugger's wait would only resume once the person came back, by which time the app has
    // given up. The request is made while this app is still in front.
    let hold: Awaited<ReturnType<typeof holdBackground>> | undefined
    const link: { current: DeviceLink | null } = { current: null }
    try {
      hold = await holdBackground()
      this.sayRaw(`background: ${hold.detail ?? "unavailable"}`, hold.held ? "info" : "warn")
      const plan = await deviceLinkPlan(this.context())
      const openLink = () => deviceLinkForPlan(plan, message => this.sayRaw(message))
      link.current = await openLink()
      const work = await import("./jit-work")
      await work.runEnableJIT(link, openLink, identifier, record.name, {
        say: (key, params, level) => this.say(key, params, level),
        sayRaw: (text, level) => this.sayRaw(text, level),
        t: this.t,
        describe: error => this.describe(error),
        fail: message => this.jitFailures.set(identifier, message),
      }, options)
    } catch (error) {
      const message = this.describe(error)
      this.jitFailures.set(identifier, message)
      this.say("apps.jitFailed", { name: record.name, message }, "error")
    } finally {
      try {
        await link.current?.close().catch(() => {})
        await hold?.release()
      } finally {
        this.jitTarget = null
        this.notify()
      }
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
      !this.isUninstalling(null, record.identifier) && record.signerKind !== "customCert" && refreshableOnDevice(record.deviceState))
    return present.filter(record => this.refreshableAccount(record))
  }

  /** The recorded Apple TV apps this account can renew. */
  get installedTvApps(): TvInstalledRecord[] {
    return new TvInstalledStore().list()
  }

  refreshableTvApps(tvUdid?: string): TvInstalledRecord[] {
    return this.installedTvApps.filter(record =>
      !this.isUninstalling(record.tvUdid, record.identifier)
      && record.signerKind !== "customCert"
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
    const accounts = new RunCache()
    try {
      const refresh: RefreshModule = await import("./refresh")
      if (!this.refreshStop) {
        this.openAccountsEarly(devices, accounts, refresh.accountOnce)
        for (const device of devices) {
          if (this.refreshStop) break
          if (device.kind === "iphone") await this.refreshPhoneDevice(device.records, options, accounts, refresh)
          else await this.refreshTvDevice(device.tv, device.records, accounts, refresh)
        }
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

  private openAccountsEarly(devices: RefreshDevice[], accounts: RunCache, accountOnce: RefreshModule["accountOnce"]): void {
    for (const record of devices.flatMap((device): InstalledRecord[] => device.records)) {
      const key = this.accountKeyOf(record)
      if (key !== null) accountOnce(accounts, key, this.openRefreshAccount).catch(() => {})
    }
  }

  private async refreshPhoneDevice(targets: InstalledRecord[], options: RefreshOptions, accounts: RunCache, refresh: RefreshModule): Promise<void> {
    const watch = new Stopwatch()
    try {
      const plan = await deviceLinkPlan(this.context(), options.background === true)
      if (this.refreshStop) return
      if (plan.kind === "rp") this.say("apps.address", { address: plan.address })
      else this.say("apps.addressDirect", { name: plan.label })
      const device = await deviceLinkForPlan(plan, message => this.sayRaw(message))
      try {
        if (this.refreshStop) return
        const link = watch.lap()
        const records: InstalledRecord[] = this.installedApps.filter((record: InstalledRecord) => !this.isUninstalling(null, record.identifier))
        const apps: DeviceApp[] = await this.readApps(device, [...records, ...targets].map((record: InstalledRecord) => record.identifier))
        if (this.refreshStop) return
        this.forgetMissing(apps, records)
        this.say("apps.linkTiming", { name: this.pairedDevice?.name ?? "iPhone", link, apps: watch.lap() })
        await this.refreshOn({
          udid: null, name: this.pairedDevice?.name ?? "iPhone", platform: "ios", onlyLocalProfiles: true, apps,
          withProfiles: use => this.withProfileStore(device, use),
          markForeign: identifier => updateDeviceStates([{ identifier, state: "foreign" }]),
          markCertificate: (identifier, status) => updateCertificateStatus(identifier, status),
          markRenewed: (record, profile) => {
            updateInstalledDates(record.identifier, profile)
            if (record.certificateSerial !== null) updateCertificateStatus(record.identifier, "valid")
            if (record.deviceState === "stale") updateDeviceStates([{ identifier: record.identifier, state: "ours" }])
          },
        }, targets, accounts, refresh)
      } finally {
        await device.close().catch((error: unknown) => this.sayRaw(this.describe(error), "warn"))
      }
    } catch (error) {
      const reason = this.describe(error)
      for (const job of this.jobs.filter(job => job.device === null && job.state === "pending")) this.failJob(job.device, job.bundleId, reason)
      this.say("apps.refreshAborted", { message: reason }, "error")
    }
  }

  private async refreshTvDevice(tv: TvRecord, targets: TvInstalledRecord[], accounts: RunCache, refresh: RefreshModule): Promise<void> {
    const watch = new Stopwatch()
    let session: TvSession | null = null
    try {
      const atv: TvModule = await import("./atv")
      if (this.refreshStop) return
      const tvSession: TvSession = await atv.openTvLink(tv, {
        onStep: message => this.sayRaw(message), isCancelled: () => this.refreshStop,
      })
      session = tvSession
      const link = watch.lap()
      const store = new TvInstalledStore()
      const apps = await atv.readTvApps(tvSession, targets.map(record => record.identifier))
      this.say("apps.linkTiming", { name: tv.name, link, apps: watch.lap() })
      const gone = missingRecords(targets, apps)
      for (const record of gone) {
        store.forget(tv.udid, record.identifier)
        this.say("apps.forgotten", { name: record.name })
      }
      const goneIds = new Set(gone.map(record => record.identifier))
      if (gone.length > 0) {
        this.jobs = this.jobs.filter(job => !(job.device === tv.udid && goneIds.has(job.bundleId)))
        this.notify()
      }
      await this.refreshOn({
        udid: tv.udid, name: tv.name, platform: "tvos", onlyLocalProfiles: false, apps,
        withProfiles: async use => {
          const profiles = await atv.openTvProfileStore(tvSession)
          try {
            return await use(profiles)
          } finally {
            await profiles.close()
          }
        },
        markForeign: identifier => store.setDeviceStates(tv.udid, [{ identifier, state: "foreign" }]),
        markCertificate: (identifier, status) => store.setCertificateStatus(tv.udid, identifier, status),
        markRenewed: (record, profile) => {
          store.updateDates(tv.udid, record.identifier, profile)
          if (record.certificateSerial !== null) store.setCertificateStatus(tv.udid, record.identifier, "valid")
          if (record.deviceState === "stale") store.setDeviceStates(tv.udid, [{ identifier: record.identifier, state: "ours" }])
        },
      }, targets.filter(record => !goneIds.has(record.identifier)), accounts, refresh)
    } catch (error) {
      if (error instanceof TvLinkCancelledError) return
      const reason = this.describe(tvLinkFailure(error))
      for (const job of this.jobs.filter(job => job.device === tv.udid && job.state === "pending")) this.failJob(job.device, job.bundleId, reason)
      this.say("apps.refreshAborted", { message: reason }, "error")
    } finally {
      if (session !== null) await session.close().catch(() => {})
    }
  }

  private accountKeyOf(record: InstalledRecord): AccountKey | null {
    const account = record.account.trim() || this.savedAccount || ""
    const teamId = record.teamId.trim() || loadTeam(account)
    return account === "" || teamId === "" ? null : { account, teamId }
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

  private async refreshOn(port: RefreshPort, targets: InstalledRecord[], accounts: RunCache, refresh: RefreshModule): Promise<void> {
    if (targets.length === 0) {
      await this.syncReminders()
      return
    }
    const watch = new Stopwatch()
    const held = port.withProfiles(store => store.copyAll())
    held.catch(() => {})
    const renewed: ProvisioningProfile[] = []
    await refresh.refreshEach<RefreshAccount, ProvisioningProfile>(targets, {
      isStopped: () => this.refreshStop,
      isListed: identifier => this.jobs.some(job => job.device === port.udid && job.bundleId === identifier),
      accountOf: record => this.refreshAccountOf(record, port),
      open: this.openRefreshAccount,
      prepare: (record, { teamId }, account) => refresh.fetchRenewedProfile({
        record, signed: port.apps.find(app => app.bundleIdentifier === record.identifier)?.entitlements ?? {},
        teamId, ...account, say: this.sayFor, platform: port.platform,
        onCertificateStatus: status => port.markCertificate(record.identifier, status),
      }),
      apply: async (record, profile) => {
        await port.withProfiles(store => store.install(profile.raw))
        port.markRenewed(record, profile)
        renewed.push(profile)
      },
      onStart: record => {
        this.setJob(port.udid, record.identifier, { state: "working" })
        this.say("apps.refreshing", { name: record.name })
      },
      onDone: record => {
        this.setJob(port.udid, record.identifier, { state: "done" })
        this.say("apps.refreshed", { name: record.name }, "ok")
      },
      onFailed: (record, error) => {
        const reason = this.describe(error)
        this.failJob(port.udid, record.identifier, reason)
        this.say("apps.refreshFailed", { name: record.name, message: reason }, "error")
      },
    }, accounts)
    const renew = watch.lap()
    await this.syncReminders()
    await this.tidyProfiles(port, held, renewed)
    this.say("apps.renewTiming", { name: port.name, renew, tidy: watch.lap() })
  }

  private refreshAccountOf(record: InstalledRecord, port: RefreshPort): AccountKey {
    const app = port.apps.find(candidate => candidate.bundleIdentifier === record.identifier)
    if (app === undefined) throw new StepError("apps.forgotten", { name: record.name })
    if (isSignedElsewhere(record, app)) {
      port.markForeign(record.identifier)
      throw new StepError("apps.signedElsewhere", { name: record.name })
    }
    const key = this.accountKeyOf(record)
    if (key === null) throw new StepError("apps.refreshNoTeam")
    return key
  }

  private readonly openRefreshAccount = async ({ account, teamId }: AccountKey): Promise<RefreshAccount> => {
    const watch = new Stopwatch()
    const { openRefreshAccount } = await import("./auth-work")
    const result: RefreshAccount = await openRefreshAccount({ account, teamId }, this.sayFor)
    this.say("apps.accountTiming", { email: account, seconds: watch.lap() })
    return result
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
    if (this.checkingDevice || this.refreshing || this.isRunning || this.hasUninstalls) {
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
    const atv: TvModule = await import("./atv")
    const session: TvSession = await openTvFor(tv, this.context(), atv)
    try {
      const facts: TvDeviceFacts = await atv.readTvFacts(session)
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

  private async readApps(device: DeviceLink, bundleIds: string[] = []): Promise<DeviceApp[]> {
    const rsd: typeof import("./rsd") = await import("./rsd")
    const installer: InstallationProxy = await rsd.InstallationProxy.connect(
      await device.open(rsd.SERVICES.installationProxy), "installer")
    try {
      const apps = Object.entries(await installer.lookupNamed(bundleIds)).map(([identifier, info]) => deviceAppFrom(identifier, info))
      if (apps.length === 0) throw new StepError("apps.deviceListEmpty")
      return apps
    } finally {
      await installer.disconnect()
    }
  }

  private async withProfileStore<T>(device: DeviceLink, use: (store: MisagentClient) => Promise<T>): Promise<T> {
    const rsd: typeof import("./rsd") = await import("./rsd")
    const store: MisagentClient = await rsd.MisagentClient.connect(await device.open(rsd.SERVICES.misagent), "misagent")
    try {
      return await use(store)
    } finally {
      await store.disconnect()
    }
  }

  private async tidyProfiles(port: RefreshPort, copying: Promise<Bytes[]>, renewed: ProvisioningProfile[]): Promise<void> {
    try {
      const held = await copying
      if (renewed.length === 0) return
      const { removeSupersededProfiles } = await import("./refresh")
      const count = await port.withProfiles(store => removeSupersededProfiles(store, held, renewed, port.onlyLocalProfiles))
      if (count > 0) this.say("apps.profilesTidied", { count })
    } catch (error) {
      this.say("apps.profilesTidyFailed", { message: this.describe(error) }, "warn")
    }
  }

  private async readDevice(device: DeviceLink): Promise<DeviceFacts> {
    const apps = await this.readApps(device)
    const raw = await this.withProfileStore(device, store => store.copyAll())
    const { readableProfiles } = await import("./refresh")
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
    if (id === "install") this.plannedSteps = null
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
    const step = this.allSteps.find(s => s.id === id)
    if (step === undefined) throw new Error(`unknown step ${id}`)
    if (this.isRunning || (id === "install" && this.installBlocked)) {
      this.say("log.busy", undefined, "warn")
      return
    }
    if (this.plannedSteps === null) this.plannedSteps = this.derivedSteps()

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
      presigned: this.presigned ?? undefined,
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
        : this.importChosen ? { source: "import", ipa: this.importedIpa } : undefined,
    }
  }

  /** An error as the log shows it: a step's key translated, anything else its own message. */
  private describe(error: unknown): string {
    if (error instanceof StepError) return this.t(error.key, error.params)
    if (error instanceof PortalError && verdictFor(error) === "expired") return this.t("signin.expired")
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

  private reopenExpiredSignIn(): void {
    if (this.isRunning || this.stateOf("signin") !== "done") return
    const signer = this.activeSigner
    if (signer?.kind === "customCert") return
    const email = this.savedAccount
    if (email === null || needsSignIn(email)) this.reset("signin")
  }

  /** Runs every gate in order, stopping at the first failure or unavailable gate. */
  async runAll(): Promise<void> {
    if (this.installBlocked) {
      this.say("log.busy", undefined, "warn")
      return
    }
    this.batch += 1
    if (this.batch === 1) this.runCache = new RunCache()
    this.reopenExpiredSignIn()
    if (this.plannedSteps === null) this.plannedSteps = this.derivedSteps()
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
      if (this.stateOf("install") === "done" && this.presigned === null && this.customBundleId !== null) {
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

export async function openSavedSession(
  email: string,
  say: EngineContext["say"],
): Promise<PortalClient | null> {
  return (await import("./auth-work")).openSavedSession(email, say)
}

export async function chooseTeam(t: Translate, teams: Team[]): Promise<Team> {
  return (await import("./auth-work")).chooseTeam(t, teams)
}

export async function askWhichCertificateToRevoke(
  t: Translate, certificates: DeveloperCertificate[],
): Promise<string | null> {
  return (await import("./auth-work")).askWhichCertificateToRevoke(t, certificates)
}

// MARK: - an app already there under another signature

type InstallTalk = Pick<EngineContext, "t" | "say">
type AppLink = Pick<DeviceLink, "open">

async function withInstaller<T>(device: AppLink, body: (proxy: InstallationProxy) => Promise<T>): Promise<T> {
  const rsd: typeof import("./rsd") = await import("./rsd")
  const proxy: InstallationProxy = await rsd.InstallationProxy.connect(await device.open(rsd.SERVICES.installationProxy), "signet-installed")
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

export async function uninstallAppOnDevice(device: AppLink, bundleId: string): Promise<boolean> {
  const rsd: typeof import("./rsd") = await import("./rsd")
  return rsd.uninstallBundle(body => withInstaller(device, body), bundleId)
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

/**
 * The address the device is reachable at right now, without bringing up a VPN.
 *
 * A run started by a Shortcut has nobody in front of the app to answer for a VPN, so it uses this:
 * whatever is live is used, and an empty answer means the run fails with a message instead of
 * starting a tunnel behind a shortcut.
 */
export async function liveReflectionAddress(): Promise<string> {
  const connection = effectiveConnection()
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
export async function reflectionForDevice(ctx: EngineContext, intervalMs = 1500): Promise<string> {
  // With a proxy tool there is nothing for us to bring up: the tool owns the one VPN slot iOS
  // allows, and the address is the one it reflects, which is why it is written down.
  const connection = effectiveConnection()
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

async function directReachability(record: LockdownRecord | null): Promise<DirectReachability> {
  if (record === null) return { state: "off", interface: null, hasInterface: false, error: "no lockdown pairing record" }
  const direct: typeof import("./direct") = await import("./direct")
  return direct.directReachability(record)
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

export async function deviceLinkForPlan(plan: DeviceLinkPlan, onStep: (message: string) => void): Promise<DeviceLink> {
  const { openDeviceLink }: typeof import("./rsd") = await import("./rsd")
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
 */
export type ReflectionState = "active" | "noService" | "off" | "unknown"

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
      const granted = await requestReflectionAccess()
      const missing = ["vpn", "localDevVPN"].filter(id => !granted.includes(id as any))
      if (missing.length > 0) throw new StepError("reflection.permission", { list: missing.join(", ") })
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
    const { runSignIn } = await import("./auth-work")
    await runSignIn(ctx)
  },
}

export const identityStep: StepDefinition = {
  id: "identity",
  titleKey: "step.identity.title",
  summaryKey: "step.identity.summary",
  run: async ctx => {
    if (activeCustomCert() !== null) return
    const { runIdentity } = await import("./auth-work")
    await runIdentity(ctx)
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

function normalizedPeerAddress(address: string): string {
  let value = address.trim().toLowerCase()
  if (value.startsWith("::ffff:")) value = value.slice(7)
  const zone = value.indexOf("%")
  return zone >= 0 ? value.slice(0, zone) : value
}

function localInterfaceAddresses(): string[] {
  const device: any = (globalThis as any).Device
  if (typeof device?.networkInterfaces !== "function") return []
  try {
    const interfaces = device.networkInterfaces() as Record<string, { address?: string }[]>
    const addresses: string[] = []
    for (const entries of Object.values(interfaces)) {
      for (const entry of entries ?? []) {
        if (typeof entry?.address === "string") addresses.push(entry.address)
      }
    }
    return addresses
  } catch {
    return []
  }
}

export function isLocalPeerAddress(remote: string, own: string[] = localInterfaceAddresses()): boolean {
  const normalized = normalizedPeerAddress(remote)
  if (normalized.length === 0) return false
  if (normalized === "127.0.0.1" || normalized === "::1") return true
  return own.some(address => normalizedPeerAddress(address) === normalized)
}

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

    let cancelled: boolean = false
    let rejectWait: ((error: StepError) => void) | null = null
    const checkCancelled: () => void = () => {
      if (cancelled) throw new StepError("step.pair.cancelled")
    }
    const cancel: () => void = () => {
      cancelled = true
      rejectWait?.(new StepError("step.pair.cancelled"))
    }
    let server: any = null
    let held: BackgroundHold | null = null
    let published: any = null
    let socket: any = null
    let paired: boolean = false
    let device: string = ""
    let accept: ((incoming: any) => void) | null = null
    stopWaitingForDevice = cancel
    try {
      ctx.say("step.pair.loading_identity")
      const { PairSetupHost, PINLESS_PIN, SocketPeer, publishPairableHost, seesOwnPairableHost }: typeof import("./rpp") = await import("./rpp")
      checkCancelled()
      const identity: HostIdentity = await store.identity()
      checkCancelled()
      const signingKey: CryptoKey = await store.signingKey(identity)
      checkCancelled()
      server = require("node:net").createServer()
      server.on("connection", (incoming: any) => {
        if (accept !== null && !cancelled) accept(incoming)
        else try { incoming.destroy() } catch {}
      })
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject)
        server.listen({ port: 0, host: "0.0.0.0" }, () => resolve())
      })
      checkCancelled()
      const port: number = server.address().port

      // The device pairs without asking for a code: the handshake says so and the SRP password is the
      // value the protocol fixes for that case. Nothing is shown, so nothing is stored either.
      const pinless: boolean = true
      const pin: string = pinless ? PINLESS_PIN : String(Math.floor(100000 + Math.random() * 900000))
      if (pinless) Storage.remove("pair.pin")
      else Storage.set("pair.pin", pin)

      // From here on the person is in Settings, so the script has to outlive the app going away.
      held = await holdOpenWhileInSettings(ctx)
      checkCancelled()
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
      checkCancelled()
      ctx.say("step.pair.browsing")
      const visible: boolean = await seesOwnPairableHost(identity.identifier)
      ctx.say(visible ? "step.pair.browseFound" : "step.pair.browseMissing", undefined, visible ? "ok" : "warn")

      checkCancelled()
      const noCard = await ctx.surface?.start(pinless ? "" : pin) ?? null
      checkCancelled()
      if (noCard !== null) ctx.say(noCard.key, { message: noCard.message ?? "" }, "warn")
      if (pinless) ctx.say("step.pair.waiting_device_pinless", { identifier: identity.identifier })
      else ctx.say("step.pair.waiting_device", { identifier: identity.identifier, pin })

      checkCancelled()
      const connected: Promise<void> = new Promise<void>((resolve, reject) => {
        rejectWait = reject
        accept = (incoming: any) => {
          const remote = String(incoming?.remoteAddress ?? "")
          if (!isLocalPeerAddress(remote)) {
            ctx.sayRaw(`rejected pairing connection from ${remote}`)
            try { incoming?.destroy() } catch { }
            return
          }
          accept = null
          socket = incoming
          if (stopWaitingForDevice === cancel) stopWaitingForDevice = null
          resolve()
          ctx.sayRaw(`pairing connection from ${remote}:${String(incoming?.remotePort ?? "")}`)
        }
        server.once("error", reject)
        server.once("close", () => reject(new StepError("step.pair.cancelled")))
      })
      await withDeadline(connected, 90_000, "Device connection timed out after 90s")
      ctx.say("step.pair.device_connected")

      // The device is at its prompt now: the moment worth drawing attention to a card the person is
      // not looking at, and the moment the page gets the code to show as well.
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
      if (stopWaitingForDevice === cancel) stopWaitingForDevice = null
      accept = null
      try { socket?.destroy() } catch {}
      try { published?.stop() } catch {}
      try { server?.close() } catch {}
      try {
        Storage.remove("pair.pin")
        if (held !== null) await ctx.surface?.finish(paired, device)
      } finally {
        await held?.release()
      }
    }
  },
}

/**
 * SideStore's newest release, standing in for the question "which app to install".
 *
 * `install.ipaURL` in `Storage` overrides it without a code change. The nightly
 * (`releases/download/nightly/SideStore.ipa`) is the build that reads the split pairing files; this
 * is the build a person without this project gets, and one they have run on iOS 27.
 */
export const DEFAULT_IPA_URL = "https://github.com/SideStore/SideStore/releases/latest/download/SideStore.ipa"

/**
 * Fetches an archive to the temporary directory and says where it landed.
 */
export async function downloadIpa(url: string, ctx: EngineContext, fileName?: string): Promise<DownloadedIpa> {
  return (await import("./install-archive")).downloadIpa(url, ctx, fileName)
}

export async function acquireArchive(
  ctx: EngineContext,
  download?: ArchiveDownload,
  chosen?: (ctx: EngineContext, choice: BuildChoice) => Promise<DownloadedIpa>,
): Promise<{ ipa: DownloadedIpa, imported: boolean }> {
  const archive = await import("./install-archive")
  return archive.acquireArchive(ctx, download, chosen)
}

export async function requestMemoryCapabilities(
  ctx: EngineContext,
  client: PortalClient,
  teamId: string,
  appId: AppId,
): Promise<string[]> {
  return (await import("./install-provision")).requestMemoryCapabilities(ctx, client, teamId, appId)
}

const INSTALL_TICK_MS = 500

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

const TV_LINK_RETRY_MS = 30_000

function waitMs(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function openTvFor(tv: TvRecord, ctx: EngineContext, atv: TvModule): Promise<TvSession> {
  try {
    return await atv.openTvLink(tv, { onStep: message => ctx.sayRaw(message) })
  } catch (error) {
    if (tv.manual && tv.ip === null) throw new StepError("install.tvNotPaired", { udid: tv.udid })
    throw tvLinkFailure(error)
  }
}

async function openTvForInstall(tv: TvRecord, ctx: EngineContext): Promise<TvSession> {
  const atv: TvModule = await import("./atv")
  try {
    return await openTvFor(tv, ctx, atv)
  } catch (error) {
    if (error instanceof StepError && (error.key === "install.tvNotPaired" || error.key === "install.tvRefused")) throw error
    ctx.say("install.tvRetrying", undefined, "warn")
    await waitMs(TV_LINK_RETRY_MS)
    return openTvFor(tv, ctx, atv)
  }
}

/**
 * What the steps before this one left behind. Each of these is a fact the person can go and fix.
 * The reflection is re-checked rather than trusted: it is the one of these that can stop being
 * true on its own, and `Connection refused` at the device link is what that looks like.
 */
async function planInstallDevice(ctx: EngineContext): Promise<InstallDevicePlan> {
  const tvRequested = (ctx.tvUdid ?? "").trim().length > 0
  const plan = tvRequested ? null : await deviceLinkPlan(ctx)
  if (plan !== null && plan.kind === "rp") {
    // The device's pairing listener exists only on its Wi-Fi interface. Without Wi-Fi the download
    // and the signature would be spent before anything could reach the device.
    const link = await reflectionSnapshot()
    if (link.state === "noService" && link.wifi === false) throw new StepError("install.needsWifi")
  }
  const directRecord = plan !== null && plan.kind === "lockdown" ? plan.record : null
  return { plan, directRecord, deviceTarget: resolveDeviceTarget(ctx, directRecord) }
}

function openInstallLink(ctx: EngineContext, plan: DeviceLinkPlan | null, target: DeviceTarget): Promise<InstallLink> {
  if (plan !== null && plan.kind === "rp") ctx.say("install.connecting", { address: plan.address })
  else if (plan !== null) ctx.say("install.connectingDirect", { name: plan.label })
  else ctx.say("install.connectingTv", { name: target.name })
  return target.tv !== null
    ? openTvForInstall(target.tv, ctx).then(session => ({ kind: "appleTv" as const, session }))
    : deviceLinkForPlan(plan!, message => ctx.sayRaw(message)).then(link => ({ kind: "iphone" as const, link }))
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
    let ticker: number | null = null
    try {
      const tracker: InstallTracker = { timeline: new InstallTimeline(), report: () => {} }
      ticker = setInterval(() => tracker.report(), INSTALL_TICK_MS)
      const services: InstallServices = {
        planInstallDevice, openInstallLink, mustReplace, removeInstalled, installTrustOf,
        activeCustomCert,
        savedPortal: async (...args) => (await import("./auth-work")).savedPortal(...args),
        signingIdentityFor: async (...args) => (await import("./auth-work")).signingIdentityFor(...args),
      }
      if (ctx.presigned === undefined) {
        const { runInstall } = await import("./install-work")
        await runInstall(ctx, tracker, services)
      } else {
        const { runPresignedInstall } = await import("./presigned-work")
        await runPresignedInstall(ctx, tracker, ctx.presigned, services)
      }
    } finally {
      if (ticker !== null) clearInterval(ticker)
      await release()
    }
  },
}

export const defaultSteps: StepDefinition[] = [
  reflectionStep, signinStep, identityStep, pairStep, installStep,
]

export function createEngine(options: EngineOptions = {}): Engine {
  const engine = new Engine(defaultSteps, options)
  engine.say("log.started")
  return engine
}
