import {
  loadIneligibleCapabilities, saveAppIdQuota, saveIneligibleCapabilities,
  type AppGroup, type AppId, type PortalClient, type RsaJwk,
} from "./apple"
import {
  capabilitiesHeldBy, capabilitiesIn, capabilityName, remoteCapabilityEnabled,
} from "./entitlements"
import type { EngineContext } from "./engine-contracts"
import { showEntitlement, entitlementDifferences } from "./entitlement-diff"
import { certificateLabel } from "./certificate-label"
import { SIDE_STORE_IDENTIFIER, type AppInfo, type SigningIdentity, type SigningKey } from "./install-shared"
import { parseProvisioningProfile, entitlementsFor, supportsPlatform, type ProvisioningProfile } from "./sign"
import { signingKeyFor } from "./signing-key"
import { StepError } from "./step-error"
import type { AppPlatform } from "./util"

export interface ProvisionRequest {
  email: string
  teamId: string
  udid: string
  deviceName: string
  app: AppInfo
  platform: AppPlatform
  customIdentifier?: string
}

export interface Provisioned {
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

export interface ProvisionServices {
  savedPortal(ctx: EngineContext, email: string): Promise<PortalClient | null>
  signingIdentityFor(ctx: EngineContext, client: PortalClient, teamId: string, key: SigningKey): Promise<SigningIdentity>
}

export function portalIdentifier(app: AppInfo, teamId: string): string {
  return `${app.identifier}.${teamId}`
}

export function requireProfilePlatform(profile: ProvisioningProfile, platform: AppPlatform): void {
  if (!supportsPlatform(profile, platform)) {
    throw new StepError("install.profilePlatformMismatch", { platforms: profile.platforms.join(", ") })
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []
}

function appGroupIdentifier(identifier: string, teamId: string, guest: boolean): string {
  return guest ? `group.${SIDE_STORE_IDENTIFIER}.${teamId}` : `group.${identifier}`
}

function altAppGroupsFor(
  appIdentifier: string, groupIdentifier: string, guest: boolean,
): string[] | undefined {
  const readsTheKey = guest || appIdentifier === SIDE_STORE_IDENTIFIER
    || appIdentifier === "com.rileytestut.AltStore"
  return readsTheKey ? [groupIdentifier] : undefined
}

function reportEntitlements(
  ctx: EngineContext,
  profile: ProvisioningProfile,
  identifier: string,
): void {
  const granted = profile.entitlements
  const claimed = entitlementsFor(profile, identifier)
  const show = (dict: Record<string, unknown>) =>
    JSON.stringify(Object.keys(dict).sort().map(key => [key, showEntitlement(dict[key])]))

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

const INELIGIBLE_MEMBERSHIP = /does not have a program membership that is eligible/i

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

export async function provisionApp(
  ctx: EngineContext, request: ProvisionRequest, services: ProvisionServices,
): Promise<Provisioned> {
  const { email, teamId, udid, deviceName, app, platform, customIdentifier } = request
  const client = await services.savedPortal(ctx, email)
  if (client === null) throw new StepError("identity.noSession", { email })
  const portalPlatform = platform === "tvOS" ? "tvos" as const : "ios" as const

  const identifier = customIdentifier ?? portalIdentifier(app, teamId)
  const groupIdentifier = appGroupIdentifier(identifier, teamId, app.guest)
  const signing = signingKeyFor(email).then(async ({ key, jwk }) =>
    ({ key, jwk, identity: await services.signingIdentityFor(ctx, client, teamId, key) }))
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

  const group = ensuredGroup
  ctx.say("install.appGroup", { identifier: group.identifier })
  appId = await client.ensureAppGroupCapability(teamId, appId)
  await client.assignAppGroup(teamId, group, appId.appIdId)
  ctx.say("install.appGroupAssigned", { appId: appId.identifier })

  const reply = await client.downloadTeamProvisioningProfile(teamId, appId.appIdId, portalPlatform)
  const profile = parseProvisioningProfile(reply.encodedProfile)
  requireProfilePlatform(profile, platform)
  ctx.say("install.profile", { name: profile.name ?? reply.filename })
  const granted = stringList(profile.entitlements["com.apple.security.application-groups"])
  if (!granted.includes(group.identifier)) {
    ctx.say("install.appGroupNotGranted", {
      identifier: group.identifier, granted: granted.join(", ") || "none",
    }, "warn")
  }
  const altAppGroups = altAppGroupsFor(app.identifier, granted[0] ?? group.identifier, app.guest)
  reportEntitlements(ctx, profile, identifier)
  if (profile.provisionedDevices !== null && !profile.provisionedDevices.includes(udid)) {
    ctx.say("install.profileWithoutDevice", { udid }, "warn")
  }

  const { key, jwk, identity } = await signing
  ctx.say(identity.reused ? "identity.certificateReused" : "identity.certificateIssued", {
    name: certificateLabel(identity.certificate),
  })
  return { client, identifier, group, granted, capabilities, profile, altAppGroups, key, jwk, identity }
}
