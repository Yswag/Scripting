const KEY = "telegram.dcKeys"
const DC_IDS = [1, 2, 3, 4, 5]

type StoredKeys = Record<string, string>

function readStored(): StoredKeys {
  try {
    const raw = Keychain.get(KEY)
    return raw ? (JSON.parse(raw) as StoredKeys) : {}
  } catch {
    return {}
  }
}

async function mainDcId(client: any): Promise<number> {
  const dcs = await client.mt.storage.dcs.fetch()
  return (dcs ?? client.mt._defaultDcs).main.id
}

export async function restoreDcKeys(client: any): Promise<void> {
  const stored = readStored()
  const main = await mainDcId(client)
  const repo = client.mt.storage.provider.authKeys
  for (const [dc, b64] of Object.entries(stored)) {
    const id = Number(dc)
    if (id === main || !b64) continue
    await repo.set(id, new Uint8Array(Buffer.from(b64, "base64")))
  }
}

export async function persistDcKeys(client: any): Promise<void> {
  const main = await mainDcId(client)
  const repo = client.mt.storage.provider.authKeys
  const next: StoredKeys = {}
  for (const id of DC_IDS) {
    if (id === main) continue
    const key: Uint8Array | null = await repo.get(id)
    if (key) next[String(id)] = Buffer.from(key).toString("base64")
  }
  const prev = readStored()
  const same =
    Object.keys(next).length === Object.keys(prev).length && Object.entries(next).every(([k, v]) => prev[k] === v)
  if (same) return
  if (Object.keys(next).length) Keychain.set(KEY, JSON.stringify(next))
  else clearDcKeys()
}

export function clearDcKeys(): void {
  try {
    Keychain.remove(KEY)
  } catch {}
}
