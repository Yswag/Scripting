import type { AppGroup, AppId, DevicePlatform, PortalClient } from "./apple"
import {
  appGroupsOf, certificateBlocksRefresh, lackingEntitlements, listsCertificate, statusOfRecord, supersededProfiles,
  updateCertificateStatus, type CertificateStatus, type InstalledRecord, type ListedCertificate,
} from "./apps"
import { StepError, type EngineContext, type RefreshJob, type Translate } from "./engine"
import { capabilitiesClaimedBy, capabilitiesToRestore, capabilityName, entitlementName } from "./entitlements"
import { RunCache } from "./run-cache"
import { certificateSerialsOf, parseProvisioningProfile, type ProvisioningProfile } from "./sign"
import { utf8, type Bytes, type PlistDict } from "./util"

export type RenewalPortal = Pick<PortalClient,
  "addAppId" | "ensureAppGroupCapability" | "assignAppGroup" | "enableCapabilities" | "downloadTeamProvisioningProfile">

export interface ProfileStore {
  install(profile: Bytes): Promise<void>
  copyAll(): Promise<Bytes[]>
  remove(profileId: string): Promise<void>
}

export type AppGroupFinder = (identifier: string, name: string) => Promise<AppGroup>

export interface Renewal {
  record: InstalledRecord
  signed: PlistDict
  teamId: string
  client: RenewalPortal
  appIds: AppId[]
  certificates: ListedCertificate[]
  appGroup: AppGroupFinder
  say: EngineContext["say"]
  platform?: DevicePlatform
  onCertificateStatus?: (status: CertificateStatus) => void
}

export interface AccountKey {
  account: string
  teamId: string
}

export interface RefreshHost<Account, Prepared> {
  isStopped(): boolean
  isListed(identifier: string): boolean
  accountOf(record: InstalledRecord): AccountKey
  open(key: AccountKey): Promise<Account>
  prepare(record: InstalledRecord, key: AccountKey, account: Account): Promise<Prepared>
  apply(record: InstalledRecord, prepared: Prepared): Promise<void>
  onStart(record: InstalledRecord): void
  onDone(record: InstalledRecord): void
  onFailed(record: InstalledRecord, error: unknown): void
}

const PREPARE_LIMIT = 3

export function accountOnce<Account>(
  accounts: RunCache, key: AccountKey, open: (key: AccountKey) => Promise<Account>,
): Promise<Account> {
  return accounts.once(`${key.account.toLowerCase()}|${key.teamId}`, () => open(key))
}

export async function refreshEach<Account, Prepared>(
  records: readonly InstalledRecord[], host: RefreshHost<Account, Prepared>, accounts: RunCache = new RunCache(),
): Promise<void> {
  const waiting = [...records]
  let device: Promise<void> = Promise.resolve()
  const onDevice = (work: () => Promise<void>): Promise<void> => {
    const turn = device.then(work)
    device = turn.catch(() => {})
    return turn
  }
  const worker = async (): Promise<void> => {
    for (let record = waiting.shift(); record !== undefined; record = waiting.shift()) {
      const current = record
      if (host.isStopped()) return
      if (!host.isListed(current.identifier)) continue
      host.onStart(current)
      try {
        const key = host.accountOf(current)
        const account = await accountOnce(accounts, key, host.open)
        const prepared = await host.prepare(current, key, account)
        await onDevice(() => host.apply(current, prepared))
        host.onDone(current)
      } catch (error) {
        host.onFailed(current, error)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PREPARE_LIMIT, records.length) }, worker))
}

export function appGroupFinder(
  client: Pick<PortalClient, "listAppGroups" | "addAppGroup">, teamId: string,
): AppGroupFinder {
  const found = new RunCache()
  const listed = (): Promise<AppGroup[]> => found.once("list", () => client.listAppGroups(teamId))
  listed().catch(() => {})
  return (identifier, name) => found.once(`group:${identifier}`, async () =>
    (await listed()).find(group => group.identifier === identifier) ?? await client.addAppGroup(teamId, identifier, name))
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

async function restoreAppGroup({ record, signed, teamId, client, appGroup }: Renewal, appId: AppId): Promise<void> {
  const identifier = record.appGroup ?? appGroupsOf(signed)[0]
  if (identifier === undefined) return
  const [group, { appIdId }] = await Promise.all([
    appGroup(identifier, record.name), client.ensureAppGroupCapability(teamId, appId),
  ])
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

function contains(bytes: Bytes, wanted: Bytes): boolean {
  for (let at = bytes.indexOf(wanted[0]); at !== -1; at = bytes.indexOf(wanted[0], at + 1)) {
    let length = 1
    while (length < wanted.length && bytes[at + length] === wanted[length]) length++
    if (length === wanted.length) return true
  }
  return false
}

export async function removeSupersededProfiles(
  store: Pick<ProfileStore, "remove">, held: readonly Bytes[], renewed: readonly ProvisioningProfile[], onlyLocalProfiles = true,
): Promise<number> {
  const identifiers = renewed.flatMap(({ applicationIdentifier }) => applicationIdentifier === null ? [] : [applicationIdentifier])
  const wanted = identifiers.map(utf8)
  const related = held.filter(bytes => wanted.some(identifier => contains(bytes, identifier)))
  const superseded = supersededProfiles([...readableProfiles(related), ...renewed], identifiers, onlyLocalProfiles)
  for (const uuid of superseded) await store.remove(uuid)
  return superseded.length
}
