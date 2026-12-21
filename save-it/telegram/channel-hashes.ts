import { getLongCtor } from "./mtcute"

const KEY = "telegram.channelHashes"

function load(): Record<string, string> {
  try {
    const raw = Storage.get<string>(KEY)
    return raw ? (JSON.parse(raw) as Record<string, string>) : {}
  } catch {
    return {}
  }
}

export function cachedChannelHash(channelId: number): any | null {
  const value = load()[String(channelId)]
  return value ? getLongCtor().fromString(value) : null
}

export function rememberChannelHash(channelId: number, accessHash: unknown): void {
  try {
    const all = load()
    all[String(channelId)] = String(accessHash)
    Storage.set(KEY, JSON.stringify(all))
  } catch {}
}

export function clearChannelHashes(): void {
  try {
    Storage.remove(KEY)
  } catch {}
}
