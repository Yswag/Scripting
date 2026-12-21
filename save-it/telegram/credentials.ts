export const TELEGRAM_API = {
  apiId: 36992119,
  apiHash: "0f62fe3c6fd70b9ec44bc8776ab1bb04",
}

export interface TelegramCredentials {
  apiId: number
  apiHash: string
}

export function loadCredentials(): TelegramCredentials {
  try {
    const id = Storage.get<string>("telegram.apiIdOverride")
    const hash = Storage.get<string>("telegram.apiHashOverride")
    const apiId = id && /^\d+$/.test(id) ? Number(id) : TELEGRAM_API.apiId
    const apiHash = hash && hash.length > 0 ? hash : TELEGRAM_API.apiHash
    return { apiId, apiHash }
  } catch {
    return { apiId: TELEGRAM_API.apiId, apiHash: TELEGRAM_API.apiHash }
  }
}

export function readCredentialOverrides(): { apiId: string; apiHash: string } {
  try {
    return {
      apiId: Storage.get<string>("telegram.apiIdOverride") ?? "",
      apiHash: Storage.get<string>("telegram.apiHashOverride") ?? "",
    }
  } catch {
    return { apiId: "", apiHash: "" }
  }
}

export function saveCredentialOverrides(apiId: string, apiHash: string): void {
  try {
    const id = apiId.trim()
    const hash = apiHash.trim()
    if (id && /^\d+$/.test(id)) Storage.set("telegram.apiIdOverride", id)
    else Storage.remove("telegram.apiIdOverride")
    if (hash) Storage.set("telegram.apiHashOverride", hash)
    else Storage.remove("telegram.apiHashOverride")
  } catch {}
}
