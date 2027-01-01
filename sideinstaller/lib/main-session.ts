const MAIN_SESSION_KEY = "main.session.id"
const IMPORT_SHARED = "importShared"
const REPLY_TIMEOUT_MS = 15_000

interface ImportSharedMessage {
  command?: unknown
  paths?: unknown
}

export function serveMainSession(handler: (paths: string[]) => Promise<boolean>): string {
  const id = ScriptSession.register(async message => {
    const payload = message as ImportSharedMessage | null
    if (payload === null || typeof payload !== "object" || payload.command !== IMPORT_SHARED || !Array.isArray(payload.paths)) {
      throw new Error("Unknown command")
    }
    return { accepted: await handler(payload.paths.map(value => String(value))) }
  })
  Storage.set(MAIN_SESSION_KEY, id)
  return id
}

export function closeMainSession(id: string): void {
  ScriptSession.unregister(id)
  if (Storage.get<string>(MAIN_SESSION_KEY) === id) Storage.remove(MAIN_SESSION_KEY)
}

export async function handToMainSession(paths: string[]): Promise<boolean | null> {
  const id = Storage.get<string>(MAIN_SESSION_KEY)
  if (typeof id !== "string" || id.length === 0) return null
  try {
    const reply = await ScriptSession.request(id, { command: IMPORT_SHARED, paths }, { timeout: REPLY_TIMEOUT_MS })
    if (reply === null || typeof reply !== "object" || Array.isArray(reply)) return null
    const accepted = (reply as { accepted?: unknown }).accepted
    return typeof accepted === "boolean" ? accepted : null
  } catch {
    return null
  }
}
