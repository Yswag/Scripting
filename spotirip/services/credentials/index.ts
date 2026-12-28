import { bytesToHex, hexToBytes, openSpotifySession } from "../spotify"
import type { Bytes, SpotifySession } from "../spotify"

export interface StoredAccount {
  username: string
  deviceId: string
  credential: Bytes
}

const KEY: string = "spotirip.account"

export function loadAccount(): StoredAccount | null {
  const raw: string | null = Keychain.get(KEY)
  if (raw === null || raw === undefined || raw === "") return null
  try {
    const parsed = JSON.parse(raw) as { username?: unknown; deviceId?: unknown; credential?: unknown }
    if (typeof parsed.username !== "string" || typeof parsed.deviceId !== "string" || typeof parsed.credential !== "string") return null
    return { username: parsed.username, deviceId: parsed.deviceId, credential: hexToBytes(parsed.credential) }
  } catch {
    return null
  }
}

export function saveAccount(account: StoredAccount): void {
  Keychain.set(KEY, JSON.stringify({ username: account.username, deviceId: account.deviceId, credential: bytesToHex(account.credential) }))
}

export function clearAccount(): void {
  Keychain.remove(KEY)
}

export async function openStoredSession(): Promise<SpotifySession | null> {
  const account: StoredAccount | null = loadAccount()
  if (account === null) return null
  return openSpotifySession({
    username: account.username,
    storedCredential: account.credential,
    deviceId: account.deviceId,
    onStoredCredential: (username: string, credential: Bytes): void => {
      saveAccount({ username, deviceId: account.deviceId, credential })
    },
  })
}
