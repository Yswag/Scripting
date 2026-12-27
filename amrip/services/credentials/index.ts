import type { AdiDevice } from "../adi"
import type { AmpCache } from "../apple/amp"
import type { StoreSession } from "../apple/store"

const IDENTITY_KEY = "amrip.store.identity"
const SESSION_KEY = "amrip.store.session"
const MEDIA_TOKEN_KEY = "amrip.store.mediaToken"
const DEVELOPER_TOKEN_KEY = "amrip.amp.developerToken"
const STOREFRONT_KEY = "amrip.amp.storefront"

export interface StoredIdentity {
  version: 1
  guid: string
  device: AdiDevice
  adiPb: string
}

function write(key: string, value: string): void {
  if (!Keychain.set(key, value)) throw new Error(`credentials: could not store ${key}`)
}

function readJson(key: string): any {
  const raw = Keychain.get(key)
  if (raw == null) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function loadIdentity(): StoredIdentity | null {
  const value = readJson(IDENTITY_KEY)
  const valid = value?.version === 1 && typeof value.guid === "string" && typeof value.adiPb === "string" &&
    typeof value.device?.UUID === "string" && typeof value.device?.identifier === "string"
  return valid ? value as StoredIdentity : null
}

export function saveIdentity(identity: StoredIdentity): void {
  write(IDENTITY_KEY, JSON.stringify(identity))
}

export function loadSession(): StoreSession | null {
  const value = readJson(SESSION_KEY)
  if (value?.version !== 1 || value.protocol !== "android_music" || typeof value.guid !== "string") return null
  return value as StoreSession
}

export function saveSession(session: StoreSession | null): void {
  if (session === null) Keychain.remove(SESSION_KEY)
  else write(SESSION_KEY, JSON.stringify(session))
}

export function isSignedIn(): boolean {
  return loadSession() !== null
}

function readText(key: string): string | null {
  const value = Keychain.get(key)
  return typeof value === "string" && value !== "" ? value : null
}

function remember(key: string, value: string | null): void {
  if (value === null) Keychain.remove(key)
  else Keychain.set(key, value)
}

export const ampCache: AmpCache = {
  developerToken: () => readText(DEVELOPER_TOKEN_KEY),
  saveDeveloperToken: token => remember(DEVELOPER_TOKEN_KEY, token),
  storefront: () => readText(STOREFRONT_KEY),
  saveStorefront: id => remember(STOREFRONT_KEY, id),
}

export function loadMediaToken(): string | null {
  return readText(MEDIA_TOKEN_KEY)
}

export function saveMediaToken(token: string | null): void {
  if (token === null) Keychain.remove(MEDIA_TOKEN_KEY)
  else write(MEDIA_TOKEN_KEY, token)
}
