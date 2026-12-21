import type { TelegramClient } from "@mtcute/core/client.js"
import { restoreDcKeys, clearDcKeys } from "./dc-keys"
import { clearChannelHashes } from "./channel-hashes"
import { TelegramError } from "./errors"

const KEY = "telegram.session"
const USERNAME_KEY = "telegram.username"

export function hasStoredSession(): boolean {
  return Keychain.contains(KEY)
}

export function saveSessionString(session: string): void {
  Keychain.set(KEY, session)
}

export function clearSession(): void {
  try {
    Keychain.remove(KEY)
  } catch {}
  try {
    Storage.remove(USERNAME_KEY)
  } catch {}
  clearDcKeys()
  clearChannelHashes()
}

const LOGOUT_TIMEOUT_MS = 3000

export async function logOut(client: any | null): Promise<void> {
  if (client) {
    try {
      await Promise.race([
        client.call({ _: "auth.logOut" }),
        new Promise<void>((resolve) => setTimeout(() => resolve(), LOGOUT_TIMEOUT_MS)),
      ])
    } catch {}
    try {
      Promise.resolve(client.close?.()).catch(() => {})
    } catch {}
  }
  clearSession()
}

export function saveUsername(username: string | null | undefined): void {
  try {
    if (username) Storage.set(USERNAME_KEY, username)
    else Storage.remove(USERNAME_KEY)
  } catch {}
}

export function getUsername(): string | null {
  try {
    return Storage.get(USERNAME_KEY) ?? null
  } catch {
    return null
  }
}

export async function connectWithStoredSession(client: TelegramClient): Promise<void> {
  const session = Keychain.get(KEY)
  if (!session) throw new TelegramError("notLoggedIn", "no telegram.session in Keychain")
  await client.importSession(session)
  try {
    await restoreDcKeys(client)
  } catch {}
  await client.connect()
}
