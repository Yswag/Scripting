// The Apple IDs this device has signed in as, and which one it signs in as now.
//
// A session is keyed by a hash of the address (`session.ts`), so the addresses themselves have to
// be kept somewhere or they could not be shown again — that is this list. The team an account signs
// under lives here too: a team belongs to the account it was chosen for, not to the app.
// It lives in the Keychain, which writes synchronously: `Storage` lost a switch when the app was
// swiped away before its write was flushed.
import { keychainStore, migrateStorageToKeychain, type KeyValueStore } from "../util"
import { accountHash, clearSession } from "./session"

const ACCOUNTS_KEY = "signin.accounts"
const ACTIVE_KEY = "signin.email"
/** What a version before the account list wrote for the account in use. */
const LEGACY_TEAM_KEY = "developer.teamId"

const ACCOUNT_STATE_PREFIXES = ["signin.", "developer.", "apple.signing_key."]

/** The Apple ID the app signs in as, or null when there is none. */
export function activeAccount(store: KeyValueStore = keychainStore()): string | null {
  const email = (store.get<string>(ACTIVE_KEY) ?? "").trim()
  return email === "" ? null : email
}

/** The Apple IDs this device has signed in as, the one in use first. */
export function loadAccounts(store: KeyValueStore = keychainStore()): string[] {
  const saved = store.get<string[]>(ACCOUNTS_KEY)
  const known = (Array.isArray(saved) ? saved : []).filter(email => typeof email === "string" && email.trim() !== "")
  const active = activeAccount(store)
  if (active === null) return known
  return [active, ...known.filter(email => email.toLowerCase() !== active.toLowerCase())]
}

/** Makes `email` the account in use, and puts it at the front of the list. */
export function rememberAccount(email: string, store: KeyValueStore = keychainStore()): void {
  const address = email.trim()
  const others = loadAccounts(store).filter(known => known.toLowerCase() !== address.toLowerCase())
  store.set(ACCOUNTS_KEY, [address, ...others])
  store.set(ACTIVE_KEY, address)
}

/**
 * Drops `email`: its saved session goes, and so does its place in the list. The account in use
 * falls back to the next one, or to none at all.
 */
export function dropAccount(email: string, store: KeyValueStore = keychainStore()): void {
  const address = email.trim().toLowerCase()
  const wasActive = activeAccount(store)?.toLowerCase() === address
  // Removed before the list is read, or `loadAccounts` would put the account in use back in it.
  if (wasActive) store.remove(ACTIVE_KEY)
  clearSession(email)
  const rest = loadAccounts(store).filter(known => known.toLowerCase() !== address)
  if (rest.length === 0) store.remove(ACCOUNTS_KEY)
  else store.set(ACCOUNTS_KEY, rest)
  if (wasActive && rest.length > 0) store.set(ACTIVE_KEY, rest[0])
}

/** Where the team chosen for `email` is kept. */
function teamKey(email: string): string {
  return `${LEGACY_TEAM_KEY}.${accountHash(email)}`
}

/**
 * The team `email` signs under. The single key a version before this one wrote is still read for
 * the account in use, so a sign-in from then does not have to be repeated.
 */
export function loadTeam(email: string, store: KeyValueStore = keychainStore()): string {
  const saved = store.get<string>(teamKey(email))
  if (typeof saved === "string" && saved.trim() !== "") return saved.trim()
  const legacy = store.get<string>(LEGACY_TEAM_KEY)
  if (typeof legacy !== "string" || legacy.trim() === "") return ""
  return activeAccount(store)?.toLowerCase() === email.trim().toLowerCase() ? legacy.trim() : ""
}

export function saveTeam(email: string, teamId: string, store: KeyValueStore = keychainStore()): void {
  store.set(teamKey(email), teamId)
  store.remove(LEGACY_TEAM_KEY)
}

/**
 * The team an account no longer needs. The single key a version before this one wrote is dropped
 * with it, since it was that account's too — it is only read for the account in use.
 */
export function forgetTeam(email: string, store: KeyValueStore = keychainStore()): void {
  store.remove(teamKey(email))
  if (activeAccount(store)?.toLowerCase() === email.trim().toLowerCase()) store.remove(LEGACY_TEAM_KEY)
}

export interface AppIdQuota {
  used: number
  total: number
  updatedAt: string
}

function quotaKey(email: string): string {
  return `developer.quota.${accountHash(email)}`
}

export function loadAppIdQuota(email: string, store: KeyValueStore = keychainStore()): AppIdQuota | null {
  const data = store.get<AppIdQuota>(quotaKey(email))
  if (data && typeof data.used === "number" && typeof data.total === "number") {
    return data
  }
  return null
}

export function saveAppIdQuota(email: string, quota: AppIdQuota, store: KeyValueStore = keychainStore()): void {
  store.set(quotaKey(email), quota)
}

function ineligibleKey(teamId: string): string {
  return `developer.ineligibleCapabilities.${teamId}`
}

export function loadIneligibleCapabilities(teamId: string, store: KeyValueStore = keychainStore()): string[] {
  const saved = store.get<string[]>(ineligibleKey(teamId))
  return Array.isArray(saved) ? saved.filter(id => typeof id === "string") : []
}

export function saveIneligibleCapabilities(teamId: string, capabilities: string[], store: KeyValueStore = keychainStore()): void {
  const merged = [...new Set([...loadIneligibleCapabilities(teamId, store), ...capabilities])]
  store.set(ineligibleKey(teamId), merged)
}

/** Moves the account list, the account in use, teams, quotas and signing keys out of `Storage`. */
export function migrateAccountStateToKeychain(): number {
  return migrateStorageToKeychain(ACCOUNT_STATE_PREFIXES)
}
