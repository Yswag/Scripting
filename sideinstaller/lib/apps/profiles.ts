import type { ProvisioningProfile } from "../sign"
import { equal, type PlistDict, type PlistValue } from "../util"

export const APP_GROUPS_ENTITLEMENT = "com.apple.security.application-groups"

const GRANTED_PREFIXES: readonly string[] = ["com.apple.developer.", "com.apple.external-accessory."]
const GRANTED_KEYS: readonly string[] = ["inter-app-audio"]

function isClaimed(value: PlistValue | undefined): boolean {
  if (value === undefined || value === null || value === false || value === "") return false
  return !Array.isArray(value) || value.length > 0
}

function needsGrant(key: string): boolean {
  return GRANTED_KEYS.includes(key) || GRANTED_PREFIXES.some(prefix => key.startsWith(prefix))
}

export function appGroupsOf(entitlements: PlistDict): string[] {
  const groups = entitlements[APP_GROUPS_ENTITLEMENT]
  return Array.isArray(groups) ? groups.filter((group): group is string => typeof group === "string") : []
}

export function lackingEntitlements(signed: PlistDict, granted: PlistDict): string[] {
  const lacking = Object.keys(signed).filter(key => needsGrant(key) && isClaimed(signed[key]) && !(key in granted))
  const groups = appGroupsOf(granted)
  return [...lacking, ...appGroupsOf(signed).filter(group => !groups.includes(group))]
}

function isWithin(older: PlistValue, newer: PlistValue): boolean {
  if (Array.isArray(older) && Array.isArray(newer)) {
    const held = new Set(newer.map(String))
    return older.every(value => held.has(String(value)))
  }
  return older === newer
}

function replaces(newer: ProvisioningProfile, older: ProvisioningProfile): boolean {
  return older.developerCertificates.every(certificate =>
    newer.developerCertificates.some(candidate => equal(candidate, certificate)))
    && Object.keys(older.entitlements).every(key =>
      key in newer.entitlements && isWithin(older.entitlements[key], newer.entitlements[key]))
}

function timeOf(value: PlistValue | undefined): number {
  return value instanceof Date ? value.getTime() : 0
}

function byAge(a: ProvisioningProfile, b: ProvisioningProfile): number {
  return timeOf(a.plist.ExpirationDate) - timeOf(b.plist.ExpirationDate)
    || timeOf(a.plist.CreationDate) - timeOf(b.plist.CreationDate)
}

export function supersededProfiles(
  profiles: readonly ProvisioningProfile[],
  applicationIdentifiers: readonly string[],
  onlyLocalProfiles = true,
): string[] {
  return applicationIdentifiers.flatMap(applicationIdentifier => {
    const held = profiles
      .filter(profile => profile.applicationIdentifier === applicationIdentifier && (!onlyLocalProfiles || profile.plist.LocalProvision === true))
      .sort(byAge)
    const newest = held.pop()
    if (newest === undefined) return []
    return held.flatMap(profile =>
      profile.uuid !== null && profile.uuid !== newest.uuid && replaces(newest, profile) ? [profile.uuid] : [])
  })
}
