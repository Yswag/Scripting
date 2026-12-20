export interface BackgroundHold {
  held: boolean
  /** Which mode answered, or why nothing did. */
  detail: string | null
  release(): Promise<void>
}

let holders = 0
let request: Promise<boolean> | null = null

function keeper(): any {
  return (globalThis as any).BackgroundKeeper
}

function notHeld(detail: string | null): BackgroundHold {
  return { held: false, detail, release: async () => {} }
}

/** The per-resource states, so a failure says which one was idle and why. */
async function describe(api: any): Promise<string> {
  try {
    const state = await api.getState()
    const modes: Record<string, any> = state?.modeStates ?? {}
    const parts = Object.entries(modes).map(([name, value]) =>
      `${name}=${value?.status ?? "?"}${value?.lastFailure ? `(${value.lastFailure})` : ""}`)
    if (parts.length > 0) return parts.join(" ")
    return String(state?.status ?? state?.lastFailure ?? "unknown")
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/** Audio is the only mode this script asks for: location would prompt for permission. */
async function askAudio(api: any, attempts = 3): Promise<boolean> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      if (await api.keepAlive("audio") === true) return true
    } catch {
      // An older build has no mode argument; the default mode is audio anyway.
    }
    if (attempt + 1 < attempts) await new Promise<void>(resolve => setTimeout(resolve, 250))
  }
  return false
}

export async function holdBackground(): Promise<BackgroundHold> {
  const api = keeper()
  if (api === undefined) return notHeld(null)
  holders += 1
  if (request === null) {
    request = askAudio(api).catch(() => false)
  }
  const ok = await request
  if (!ok) {
    holders -= 1
    if (holders === 0) request = null
    return notHeld(await describe(api))
  }
  let released = false
  return {
    held: true,
    detail: "audio",
    async release() {
      if (released) return
      released = true
      holders -= 1
      if (holders > 0) return
      request = null
      try {
        await api.stopKeepAlive()
      } catch {
      }
    },
  }
}
