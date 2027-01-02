const MAIN_SESSION_KEY = "main.session.id"
const IMPORT_SHARED = "importShared"
const ENABLE_JIT = "enableJit"
const REPLY_TIMEOUT_MS = 15_000

export interface JitRequest {
  identifier: string
  pid: number | null
}

export function readJitRequest(identifier: unknown, pid: unknown): JitRequest | null {
  if (typeof identifier !== "string" || identifier.length === 0) return null
  const text: string = String(pid ?? "")
  if (text.length === 0) return { identifier, pid: null }
  const value: number = /^\d+$/.test(text) ? Number(text) : 0
  return value > 0 && Number.isSafeInteger(value) ? { identifier, pid: value } : null
}

type MainSessionRequest =
  | { command: typeof IMPORT_SHARED, paths: string[] }
  | { command: typeof ENABLE_JIT, identifier: string, pid: number | null }

export interface MainSessionHandlers {
  importShared(paths: string[]): Promise<boolean>
  enableJit(request: JitRequest): boolean
}

export function serveMainSession(handlers: MainSessionHandlers): string {
  const id = ScriptSession.register(async message => {
    const payload = message as { command?: unknown, paths?: unknown, identifier?: unknown, pid?: unknown } | null
    if (payload !== null && typeof payload === "object") {
      if (payload.command === IMPORT_SHARED && Array.isArray(payload.paths)) {
        return { accepted: await handlers.importShared(payload.paths.map(value => String(value))) }
      }
      const jit = payload.command === ENABLE_JIT ? readJitRequest(payload.identifier, payload.pid) : null
      if (jit !== null) return { accepted: handlers.enableJit(jit) }
    }
    throw new Error("Unknown command")
  })
  Storage.set(MAIN_SESSION_KEY, id)
  return id
}

export function closeMainSession(id: string): void {
  ScriptSession.unregister(id)
  if (Storage.get<string>(MAIN_SESSION_KEY) === id) Storage.remove(MAIN_SESSION_KEY)
}

async function askMainSession(request: MainSessionRequest): Promise<boolean | null> {
  const id = Storage.get<string>(MAIN_SESSION_KEY)
  if (typeof id !== "string" || id.length === 0) return null
  try {
    const reply = await ScriptSession.request(id, request, { timeout: REPLY_TIMEOUT_MS })
    if (reply === null || typeof reply !== "object" || Array.isArray(reply)) return null
    const accepted = (reply as { accepted?: unknown }).accepted
    return typeof accepted === "boolean" ? accepted : null
  } catch {
    return null
  }
}

export function handToMainSession(paths: string[]): Promise<boolean | null> {
  return askMainSession({ command: IMPORT_SHARED, paths })
}

export function handJitToMainSession(request: JitRequest): Promise<boolean | null> {
  return askMainSession({ command: ENABLE_JIT, ...request })
}
