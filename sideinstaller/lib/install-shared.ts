import type { PortalClient, ensureSigningIdentity } from "./apple"
import type { CustomCertificateRecord } from "./custom-certs"
import type {
  DeviceLinkPlan, DeviceTarget, EngineContext, InstallDevicePlan, InstallLink, InstallTrust,
} from "./engine-contracts"
import { InstallTimeline, RateMeter, transferProgress, type ForegroundTask } from "./progress"
import { InstallUnconfirmedError, StreamInstallError, type DeviceLink, type InstallProgress } from "./rsd"
import type { ProvisioningProfile } from "./sign"
import { StepError } from "./step-error"
import type { AppPlatform, IpaManifest } from "./util"

export const SIDE_STORE_IDENTIFIER = "com.SideStore.SideStore"

export interface AppInfo {
  identifier: string
  version: string
  name: string
  guest: boolean
  platforms: AppPlatform[]
}

export function appInfoFrom(manifest: IpaManifest): AppInfo {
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

export function sameApp(a: AppInfo, b: AppInfo): boolean {
  return a.identifier === b.identifier && a.version === b.version && a.name === b.name && a.guest === b.guest
    && a.platforms.join(",") === b.platforms.join(",")
}

export function requireIpaPlatform(app: AppInfo, platform: AppPlatform): void {
  if (app.platforms.length > 0 && !app.platforms.includes(platform)) {
    throw new StepError("install.ipaPlatformMismatch", { platforms: app.platforms.join(", ") })
  }
}

export type AppLink = Pick<DeviceLink, "open">

export interface InstallTracker {
  timeline: InstallTimeline
  report: () => void
}

export function installProgress(ctx: EngineContext, tracker: InstallTracker) {
  const meter = new RateMeter()
  let foreground: ForegroundTask | null = null
  let sent = 0
  let planned = 0
  let devicePercent: number | null = null

  const reportTransfer = () => ctx.progress?.(transferProgress(tracker.timeline.fraction(), foreground, sent, planned, meter, ctx.t))
  const reportDevice = () => ctx.progress?.({
    phase: "device",
    fraction: tracker.timeline.fraction(),
    key: "install.phase.device",
    params: { percent: devicePercent ?? 0 },
  })
  const prepare = (): void => {
    tracker.report = () => ctx.progress?.({ phase: "prepare", fraction: tracker.timeline.fraction(), key: "install.phase.prepare" })
    tracker.report()
  }
  const enterTransfer = (task: ForegroundTask | null = null): void => {
    foreground = task
    tracker.timeline.enter("transfer")
    tracker.report = reportTransfer
    reportTransfer()
  }
  const setForeground = (task: ForegroundTask | null): void => {
    foreground = task
  }
  const restartRate = (): void => {
    meter.restart()
  }
  const resetUpload = (): void => {
    sent = 0
    planned = 0
    meter.restart()
  }
  const upload = (bytes: number, total: number): void => {
    tracker.timeline.enter("transfer")
    tracker.timeline.measure(total > 0 ? bytes / total : 0)
    sent = bytes
    planned = total
    meter.sample(bytes)
    reportTransfer()
  }
  const enterDevice = (): void => {
    tracker.timeline.enter("device")
    tracker.report = reportDevice
  }
  const reportInstall = (update: InstallProgress): void => {
    devicePercent = update.percent ?? devicePercent
    enterDevice()
    tracker.timeline.measure(update.percent === null ? null : update.percent / 100)
    reportDevice()
    ctx.say("install.progress", { percent: devicePercent ?? 0, phase: update.status })
  }
  return {
    prepare, enterTransfer, reportTransfer, setForeground, restartRate, resetUpload, upload,
    enterDevice, reportDevice, reportInstall,
  }
}

export function withoutResult(error: unknown): unknown {
  if (!(error instanceof StreamInstallError)) return error
  if (error.kind === "cancelled") return new StepError("install.cancelled")
  return error.kind === "unanswered" ? new StepError("install.unanswered") : error
}

export function installOutcomeError(error: unknown): unknown {
  return error instanceof InstallUnconfirmedError ? new StepError("install.unanswered") : error
}

export type SigningKey = Parameters<typeof ensureSigningIdentity>[2]
export type SigningIdentity = Awaited<ReturnType<typeof ensureSigningIdentity>>

export interface InstallServices {
  planInstallDevice(ctx: EngineContext): Promise<InstallDevicePlan>
  openInstallLink(ctx: EngineContext, plan: DeviceLinkPlan | null, target: DeviceTarget): Promise<InstallLink>
  mustReplace(
    ctx: Pick<EngineContext, "t" | "say">, device: AppLink, app: { identifier: string, name: string }, claimed: () => Promise<string>,
  ): Promise<boolean>
  removeInstalled(
    ctx: Pick<EngineContext, "t" | "say">, device: AppLink, app: { identifier: string, name: string },
  ): Promise<void>
  installTrustOf(profile: ProvisioningProfile, custom: boolean, platform: AppPlatform): InstallTrust
  savedPortal(ctx: EngineContext, email: string): Promise<PortalClient | null>
  signingIdentityFor(ctx: EngineContext, client: PortalClient, teamId: string, key: SigningKey): Promise<SigningIdentity>
  activeCustomCert(): CustomCertificateRecord | null
}
