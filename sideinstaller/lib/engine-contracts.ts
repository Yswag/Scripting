import type { TvRecord, TvSession } from "./atv"
import type { BuildChoice } from "./builds"
import type { LockdownRecord } from "./direct"
import type { TranslationKey } from "./i18n"
import type { IpaSignature, PresignedKind } from "./presigned"
import type { StepProgress } from "./progress"
import type { DeviceLink } from "./rsd"
import type { RunCache } from "./run-cache"
import type { AppPlatform } from "./util"

export type LogLevel = "info" | "ok" | "warn" | "error"

export type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string

export interface PairingCardProblem {
  key: TranslationKey
  message?: string
}

export interface PairingCodeSurface {
  start(pin: string): Promise<PairingCardProblem | null> | PairingCardProblem | null
  prompt(pin: string): Promise<void> | void
  finish(paired: boolean, device: string): Promise<void> | void
}

export interface DownloadedIpa {
  path: string
  bytes: number
}

export interface SourceTarget {
  name: string
  version: string
  url: string
  sha256?: string
  iconURL?: string
  tint?: string
  build?: BuildChoice
}

export interface PresignedImport {
  kind: PresignedKind
  signature: IpaSignature
}

export interface EngineContext {
  say: (key: TranslationKey, params?: Record<string, string | number>, level?: LogLevel) => void
  sayRaw: (text: string, level?: LogLevel) => void
  t: Translate
  directory: string
  surface: PairingCodeSurface | null
  build?: { source: "import", ipa: DownloadedIpa | null } | { source: "source", target: SourceTarget }
  forcePairing?: boolean
  tvUdid?: string
  customBundleId?: string
  presigned?: PresignedImport
  requestMoreMemory?: boolean
  progress?: (update: StepProgress | null) => void
  cache?: RunCache
}

export type RefreshState = "pending" | "working" | "done" | "failed"

export interface RefreshJob {
  device: string | null
  bundleId: string
  name: string
  state: RefreshState
  reason: string
}

export type DeviceLinkPlan =
  | { kind: "lockdown", record: LockdownRecord, label: string }
  | { kind: "rp", address: string }

export type InstallTrust = "none" | "appleId" | "developer"

export type TargetKind = "iphone" | "appleTv"

export interface DeviceTarget {
  kind: TargetKind
  platform: AppPlatform
  udid: string
  name: string
  tv: TvRecord | null
}

export interface InstallDevicePlan {
  plan: DeviceLinkPlan | null
  directRecord: LockdownRecord | null
  deviceTarget: DeviceTarget
}

export type InstallLink =
  | { kind: "iphone", link: DeviceLink }
  | { kind: "appleTv", session: TvSession }
