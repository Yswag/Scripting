// A key-value store, and the two implementations this project uses.
//
// Injected rather than reached for. Reading the global `Storage` is per-script permission-gated and
// can prompt, which hangs anything unattended, so every module that persists something takes a
// store and the tests hand it one that lives in memory.
export interface KeyValueStore {
  get<T>(key: string): T | null
  set<T>(key: string, value: T): void
  remove(key: string): void
  unreadable?(key: string): boolean
}

/** The real one: the app's per-script `Storage`, which outlives the script that wrote it. */
export function globalStore(): KeyValueStore {
  return {
    get: <T,>(key: string) => Storage.get<T>(key),
    set: <T,>(key: string, value: T) => { Storage.set(key, value) },
    remove: (key: string) => { Storage.remove(key) },
  }
}

/** An in-memory store, for tests and for anything that must not touch the device. */
export function memoryStore(seed: Record<string, unknown> = {}): KeyValueStore {
  const map = new Map<string, unknown>(Object.entries(seed))
  return {
    get: <T,>(key: string) => (map.has(key) ? (map.get(key) as T) : null),
    set: <T,>(key: string, value: T) => { map.set(key, value) },
    remove: (key: string) => { map.delete(key) },
  }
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

function secretIsUnreadable(key: string): boolean {
  const store: any = keychain()
  if (store === null) return false
  try {
    const value: unknown = store.get(key)
    if (typeof value === "string") return false
    return typeof store.contains === "function" && store.contains(key) === true
  } catch {
    return true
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

/**
 * The same interface over the Keychain: JSON text per key, written synchronously so it survives
 * nothing being flushed. A value still in `Storage` is read and moved over.
 */
export function keychainStore(): KeyValueStore {
  return {
    get: <T,>(key: string) => {
      const text = readSecret(key)
      if (text !== null) {
        try {
          return JSON.parse(text) as T
        } catch {
          return null
        }
      }
      const legacy = Storage.get<T>(key)
      if (legacy === null || legacy === undefined) return null
      if (writeSecret(key, JSON.stringify(legacy))) Storage.remove(key)
      return legacy
    },
    set: <T,>(key: string, value: T) => {
      const text = JSON.stringify(value)
      if (typeof text === "string" && writeSecret(key, text)) Storage.remove(key)
      else Storage.set(key, value)
    },
    remove: (key: string) => {
      removeSecret(key)
      Storage.remove(key)
    },
    unreadable: (key: string) => secretIsUnreadable(key),
  }
}

/** Moves every `Storage` entry whose key starts with one of `prefixes` into the Keychain. */
export function migrateStorageToKeychain(prefixes: string[]): number {
  let keys: string[]
  try {
    keys = Storage.keys().filter(key => prefixes.some(prefix => key.startsWith(prefix)))
  } catch {
    return 0
  }
  let moved = 0
  for (const key of keys) {
    const value = Storage.get<unknown>(key)
    if (value === null || value === undefined || typeof value === "function") {
      Storage.remove(key)
      continue
    }
    const text = JSON.stringify(value)
    if (typeof text !== "string" || !writeSecret(key, text)) continue
    Storage.remove(key)
    moved++
  }
  return moved
}
