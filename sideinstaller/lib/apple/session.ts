// The persisted developer session: the (adsid, xcode.auth token) pair, its expiry, and the
// anisette identity the token was issued to.
//
// Kept in Scripting's Keychain, one encrypted item per account, keyed on a hash of the address.
// Storage was the first home and lost writes that were still pending when the app was swiped away;
// the Keychain write is synchronous and survives that. Older sessions are moved over on first read
// (`migrateSessionsToKeychain`).
import { toHex } from "../util"
import { hashWith } from "../util"
import { AnisetteIdentityRef } from "./anisette"
import { AppToken } from "./grandslam"
import { PortalError, SESSION_EXPIRED_CODE } from "./http"

const sha256 = hashWith("SHA-256")

/** Reuse a token until ten minutes before Apple says it dies. */
export const EXPIRY_MARGIN_SECONDS = 600

export interface SavedSession {
  adsid: string
  token: string
  /** Seconds since the epoch, or 0 when Apple's `expiry` could not be read as a date. */
  expiresAt: number
  duration: number
  /** Which anisette server, and which of its identities, this token belongs to. */
  anisette: AnisetteIdentityRef
}

/** Apple keys a session on the address; hashing keeps it out of storage in the clear. */
export function accountHash(email: string): string {
  return toHex(sha256(new TextEncoder().encode(email.toLowerCase())))
}

export function sessionKey(email: string): string {
  return `developer_session.${accountHash(email)}`
}

interface SecretStore {
  get(key: string): string | null
  set(key: string, value: string): boolean
  remove(key: string): void
}

function keychain(): SecretStore | null {
  const kc: any = (globalThis as any).Keychain
  if (typeof kc?.get !== "function" || typeof kc?.set !== "function" || typeof kc?.remove !== "function") return null
  return kc as SecretStore
}

function readSecret(key: string): string | null {
  const store = keychain()
  if (store === null) return null
  try {
    const value = store.get(key)
    return typeof value === "string" && value.length > 0 ? value : null
  } catch {
    return null
  }
}

function writeSecret(key: string, text: string): boolean {
  const store = keychain()
  if (store === null) return false
  try {
    return store.set(key, text) === true
  } catch {
    return false
  }
}

function removeSecret(key: string): void {
  const store = keychain()
  if (store === null) return
  try {
    store.remove(key)
  } catch {
  }
}

function normaliseSession(value: unknown): SavedSession | null {
  if (value === null || typeof value !== "object") return null
  const saved = value as Record<string, unknown>
  if (typeof saved.token !== "string" || typeof saved.adsid !== "string" || saved.token === "") return null
  return {
    adsid: saved.adsid,
    token: saved.token,
    expiresAt: typeof saved.expiresAt === "number" ? saved.expiresAt : 0,
    duration: typeof saved.duration === "number" ? saved.duration : 0,
    anisette: (saved.anisette as AnisetteIdentityRef | undefined) ?? { server: "", identityKey: "" },
  }
}

export function saveSession(email: string, token: AppToken, anisette: AnisetteIdentityRef): SavedSession {
  const session: SavedSession = {
    adsid: token.adsid,
    token: token.token,
    expiresAt: token.expiresAt,
    duration: token.duration,
    anisette,
  }
  const key = sessionKey(email)
  if (!writeSecret(key, JSON.stringify(session))) Storage.set(key, session)
  else Storage.remove(key)
  return session
}

export function loadSession(email: string): SavedSession | null {
  const key = sessionKey(email)
  const text = readSecret(key)
  if (text !== null) {
    try {
      return normaliseSession(JSON.parse(text))
    } catch {
      return null
    }
  }
  const legacy = normaliseSession(Storage.get<unknown>(key))
  if (legacy === null) return null
  if (writeSecret(key, JSON.stringify(legacy))) Storage.remove(key)
  return legacy
}

export function clearSession(email: string): void {
  const key = sessionKey(email)
  removeSecret(key)
  Storage.remove(key)
}

export function expireSession(email: string, token: string): boolean {
  if (loadSession(email)?.token !== token) return false
  clearSession(email)
  return true
}

/** Moves every session still sitting in `Storage` into the Keychain. Returns how many moved. */
export function migrateSessionsToKeychain(): number {
  let keys: string[]
  try {
    keys = Storage.keys().filter(key => key.startsWith("developer_session."))
  } catch {
    return 0
  }
  let moved = 0
  for (const key of keys) {
    const session = normaliseSession(Storage.get<unknown>(key))
    if (session === null) {
      Storage.remove(key)
      continue
    }
    if (!writeSecret(key, JSON.stringify(session))) continue
    Storage.remove(key)
    moved++
  }
  return moved
}

/**
 * Whether a saved token can be used without touching GrandSlam at all. An unknown expiry is
 * treated as usable: the portal answers 1100 for a dead token anyway, and that path drops
 * the session, so guessing "unusable" would only cost a full sign-in.
 */
export function isSessionUsable(session: SavedSession, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (session.expiresAt === 0) return true
  return nowSeconds < session.expiresAt - EXPIRY_MARGIN_SECONDS
}

export function needsSignIn(email: string): boolean {
  const session = loadSession(email)
  return session === null || !isSessionUsable(session)
}

/**
 * What a portal failure means for the saved session. `1100` (and an HTTP 401) is "ask again",
 * so the session is dropped; `1102` and `2160` are the account refusing outright, and
 * retrying sign-in cannot change that.
 */
export type SessionVerdict = "usable" | "expired" | "refused"

export function verdictFor(error: unknown): SessionVerdict {
  if (error instanceof PortalError) {
    if (error.code === SESSION_EXPIRED_CODE) return "expired"
    if (error.code === 1102 || error.code === 2160) return "refused"
    return "usable"
  }
  const status = (error as { status?: number })?.status
  return status === 401 ? "expired" : "usable"
}
