import { createAdiDevice, startAdiMachine } from "../adi"
import { AmpClient } from "../apple/amp"
import { StoreClient, type StoreChange } from "../apple/store"
import { ampCache, loadIdentity, loadMediaToken, loadSession, saveIdentity, saveMediaToken, saveSession, type StoredIdentity } from "../credentials"
import { randomBytes, toHex } from "../encoding"

export interface OpenAppleSessionOptions {
  promptCode?: () => Promise<string | null>
  log?: (line: string) => void
}

export interface AppleSession {
  store: StoreClient
  amp: AmpClient
  login(email: string, password: string): Promise<void>
  logout(): void
  close(): void
}

function loadOrCreateIdentity(): StoredIdentity {
  const stored = loadIdentity()
  if (stored !== null) return stored
  const created: StoredIdentity = {
    version: 1,
    guid: toHex(randomBytes(6)).toUpperCase(),
    device: createAdiDevice(),
    adiPb: "",
  }
  saveIdentity(created)
  return created
}

export async function openAppleSession(options: OpenAppleSessionOptions = {}): Promise<AppleSession> {
  let identity = loadOrCreateIdentity()
  const adi = await startAdiMachine(identity.device, identity.adiPb === "" ? null : identity.adiPb)
  const persist = (change: StoreChange): void => {
    if (change.adiPb !== undefined) {
      identity = { ...identity, adiPb: change.adiPb }
      saveIdentity(identity)
    }
    if (change.session !== undefined) saveSession(change.session)
  }
  const store = new StoreClient({
    identity: { guid: identity.guid, device: identity.device },
    adi,
    session: loadSession(),
    promptCode: options.promptCode,
    onChange: persist,
    log: options.log,
  })
  let generation = 0
  const mintMediaToken = async (developerToken: string): Promise<string> => {
    const started = generation
    const token = await store.createMusicToken(developerToken)
    if (started !== generation) throw new Error("account: account changed during the request")
    saveMediaToken(token)
    return token
  }
  const amp = new AmpClient({
    cache: ampCache,
    mediaToken: async (developerToken: string) => loadMediaToken() ?? mintMediaToken(developerToken),
    refreshMediaToken: mintMediaToken,
    log: options.log,
  })
  const forgetMediaToken = (): void => {
    generation += 1
    saveMediaToken(null)
    amp.resetAccount()
  }
  return {
    store,
    amp,
    async login(email: string, password: string): Promise<void> {
      await store.login(email, password)
      forgetMediaToken()
    },
    logout(): void {
      store.logout()
      forgetMediaToken()
    },
    close: () => adi.stop(),
  }
}
