import type { AppId, DevicePlatform, PortalClient } from "./apple"
import {
  appGroupsOf, certificateBlocksRefresh, lackingEntitlements, listsCertificate, statusOfRecord, supersededProfiles,
  updateCertificateStatus, type CertificateStatus, type InstalledRecord, type ListedCertificate,
} from "./apps"
import { StepError, type EngineContext, type RefreshJob, type Translate } from "./engine"
import { capabilitiesClaimedBy, capabilitiesToRestore, capabilityName, entitlementName } from "./entitlements"
import { RunCache } from "./run-cache"
import { certificateSerialsOf, parseProvisioningProfile, type ProvisioningProfile } from "./sign"
import type { Bytes, PlistDict } from "./util"

export type RenewalPortal = Pick<PortalClient,
  "addAppId" | "ensureAppGroup" | "ensureAppGroupCapability" | "assignAppGroup" | "enableCapabilities" | "downloadTeamProvisioningProfile">

export interface ProfileStore {
  install(profile: Bytes): Promise<void>
  copyAll(): Promise<Bytes[]>
  remove(profileId: string): Promise<void>
}

export interface Renewal {
  record: InstalledRecord
  signed: PlistDict
  teamId: string
  client: RenewalPortal
  appIds: AppId[]
  certificates: ListedCertificate[]
  say: EngineContext["say"]
  platform?: DevicePlatform
  onCertificateStatus?: (status: CertificateStatus) => void
}

export interface AccountKey {
  account: string
  teamId: string
}

export interface RefreshHost<Account> {
  isStopped(): boolean
  isListed(identifier: string): boolean
  accountOf(record: InstalledRecord): AccountKey
  open(key: AccountKey): Promise<Account>
  renew(record: InstalledRecord, key: AccountKey, account: Account): Promise<void>
  onStart(record: InstalledRecord): void
  onDone(record: InstalledRecord): void
  onFailed(record: InstalledRecord, error: unknown): void
}

export async function refreshEach<Account>(records: readonly InstalledRecord[], host: RefreshHost<Account>): Promise<void> {
  const accounts = new RunCache()
  for (const record of records) {
    if (host.isStopped()) return
    if (!host.isListed(record.identifier)) continue
    host.onStart(record)
    try {
      const key = host.accountOf(record)
      const account = await accounts.once(`${key.account.toLowerCase()}|${key.teamId}`, () => host.open(key))
      await host.renew(record, key, account)
      host.onDone(record)
    } catch (error) {
      host.onFailed(record, error)
    }
  }
}

export interface RefreshSummary {
  total: number
  refreshed: number
  failures: { name: string, reason: string }[]
  isFinished: boolean
  message: string | null
}

export function summarizeRefresh(jobs: readonly RefreshJob[], message: string | null = null): RefreshSummary {
  const failed = jobs.filter(job => job.state === "failed")
  const refreshed = jobs.filter(job => job.state === "done").length
  return {
    total: jobs.length,
    refreshed,
    failures: failed.map(({ name, reason }) => ({ name, reason })),
    isFinished: refreshed + failed.length === jobs.length,
    message,
  }
}

export function refreshReport(summary: RefreshSummary, t: Translate): string {
  if (summary.message !== null) return summary.message
  const count = t(summary.isFinished ? "intent.done" : "intent.unfinished", {
    refreshed: summary.refreshed, total: summary.total,
  })
  return [count, ...summary.failures.map(({ name, reason }) => t("apps.refreshFailed", { name, message: reason }))].join("\n")
}

function requireCertificate({ record, certificates, onCertificateStatus }: Renewal): void {
  const status = statusOfRecord(record, certificates)
  if (!certificateBlocksRefresh(status)) return
  if (onCertificateStatus !== undefined) onCertificateStatus(status)
  else updateCertificateStatus(record.identifier, status)
  throw new StepError(status === "revoked" ? "apps.certificateRevoked" : "apps.certificateExpired", { name: record.name })
}

async function registeredAppId({ record, teamId, client, appIds, say }: Renewal): Promise<AppId> {
  const known = appIds.find(candidate => candidate.identifier === record.identifier)
  if (known !== undefined) return known
  const added = await client.addAppId(teamId, record.identifier, record.name)
  appIds.push(added)
  say("apps.appIdAdded", { identifier: record.identifier })
  return added
}

async function restoreAppGroup({ record, signed, teamId, client }: Renewal, appId: AppId): Promise<void> {
  const identifier = record.appGroup ?? appGroupsOf(signed)[0]
  if (identifier === undefined) return
  const group = await client.ensureAppGroup(teamId, record.name, identifier)
  const { appIdId } = await client.ensureAppGroupCapability(teamId, appId)
  await client.assignAppGroup(teamId, group, appIdId)
}

async function restoreCapabilities({ record, signed, teamId, client, say }: Renewal, appId: AppId): Promise<void> {
  const wanted = [...new Set([...record.capabilities, ...capabilitiesClaimedBy(signed)])]
  const missing = capabilitiesToRestore(wanted, appId.features)
  if (missing.length === 0) return
  const outcomes = await client.enableCapabilities(teamId, appId.appIdId, missing, appId)
  const refused = outcomes.find(outcome => !outcome.ok)
  if (refused !== undefined) {
    throw new StepError("apps.capabilityRestoreFailed", {
      name: capabilityName(refused.capability), message: refused.error,
    })
  }
  say("apps.capabilitiesRestored", { names: missing.map(capabilityName).join(", ") }, "ok")
}

function requireMatch({ record, signed }: Renewal, profile: ProvisioningProfile): void {
  const lacking = lackingEntitlements(signed, profile.entitlements)
  if (lacking.length > 0) {
    throw new StepError("apps.profileLacksEntitlements", {
      name: record.name, names: lacking.map(entitlementName).join(", "),
    })
  }
  if (!listsCertificate(record.certificateSerial, certificateSerialsOf(profile))) {
    throw new StepError("apps.profileLacksCertificate", { name: record.name })
  }
}

export async function fetchRenewedProfile(renewal: Renewal): Promise<ProvisioningProfile> {
  requireCertificate(renewal)
  const appId = await registeredAppId(renewal)
  await restoreAppGroup(renewal, appId)
  await restoreCapabilities(renewal, appId)
  const reply = await renewal.client.downloadTeamProvisioningProfile(renewal.teamId, appId.appIdId, renewal.platform)
  const profile = parseProvisioningProfile(reply.encodedProfile)
  requireMatch(renewal, profile)
  return profile
}

export function readableProfiles(raw: readonly Bytes[]): ProvisioningProfile[] {
  return raw.flatMap(bytes => {
    try {
      return [parseProvisioningProfile(bytes)]
    } catch {
      return []
    }
  })
}

export async function removeSupersededProfiles(
  store: ProfileStore, applicationIdentifiers: readonly string[], onlyLocalProfiles = true,
): Promise<number> {
  const superseded = supersededProfiles(readableProfiles(await store.copyAll()), applicationIdentifiers, onlyLocalProfiles)
  for (const uuid of superseded) await store.remove(uuid)
  return superseded.length
}
