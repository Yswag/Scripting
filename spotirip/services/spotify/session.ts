import { accesspointCandidates, resolveEndpoints, spclientCandidates, type SpotifyEndpoints } from "./apresolve"
import { accesspointLogin } from "./ap"
import { requestClientToken } from "./client-token"
import { login5Stored, type Login5Session } from "./login5"
import { Spclient } from "./spclient"
import { anonymousDeviceId, webPlayerCredentials, type WebCredentials } from "./weblogin"
import type { Bytes } from "./crypto"

export interface StoredSpotifyAccount {
  username: string
  storedCredential: Bytes
  deviceId: string
}

export interface SpotifySession {
  username: string
  deviceId: string
  clientToken: string
  isAnonymous: boolean
  spclient: Spclient
  accessToken(): Promise<string>
  refresh(): Promise<void>
}

export interface OpenSessionOptions extends StoredSpotifyAccount {
  endpoints?: SpotifyEndpoints
  onStoredCredential?: (username: string, storedCredential: Bytes) => void
}

export async function openSpotifySession(options: OpenSessionOptions): Promise<SpotifySession> {
  const endpoints: SpotifyEndpoints = options.endpoints ?? (await resolveEndpoints())
  const clientToken = await requestClientToken(options.deviceId)
  let login = await login5Stored(options.username, options.storedCredential, options.deviceId, clientToken)
  let refreshing: Promise<Login5Session> | null = null
  const applyLogin = (next: Login5Session): void => {
    login = next
    options.onStoredCredential?.(next.username === "" ? options.username : next.username, next.storedCredential)
  }
  applyLogin(login)
  const refreshLogin = (): Promise<Login5Session> => {
    if (refreshing === null) {
      const pending: Promise<Login5Session> = login5Stored(login.username === "" ? options.username : login.username, login.storedCredential, options.deviceId, clientToken)
        .then((next: Login5Session): Login5Session => {
          applyLogin(next)
          return next
        })
        .finally((): void => { refreshing = null })
      refreshing = pending
    }
    return refreshing
  }
  const tokenProvider = async (forceNew: boolean): Promise<string> => {
    if (forceNew || Date.now() >= login.expiresAt - 60000) await refreshLogin()
    return login.accessToken
  }
  const spclient = new Spclient({
    addresses: spclientCandidates(endpoints),
    deviceId: options.deviceId,
    clientToken,
    tokenProvider,
  })
  return {
    username: login.username === "" ? options.username : login.username,
    deviceId: options.deviceId,
    clientToken,
    isAnonymous: false,
    spclient,
    accessToken: (): Promise<string> => tokenProvider(false),
    refresh: async (): Promise<void> => {
      await tokenProvider(true)
    },
  }
}

export async function openAnonymousSession(): Promise<SpotifySession> {
  const endpoints: SpotifyEndpoints = await resolveEndpoints()
  const deviceId: string = await anonymousDeviceId()
  let credentials: WebCredentials = await webPlayerCredentials()
  let refreshing: Promise<WebCredentials> | null = null
  let spclient: Spclient | null = null
  const refreshCredentials = (): Promise<WebCredentials> => {
    if (refreshing === null) {
      refreshing = webPlayerCredentials(true)
        .then((next: WebCredentials): WebCredentials => {
          credentials = next
          spclient?.setClientToken(next.clientToken)
          return next
        })
        .finally((): void => { refreshing = null })
    }
    return refreshing
  }
  const tokenProvider = async (forceNew: boolean): Promise<string> => {
    if (forceNew || Date.now() >= credentials.expiresAt - 60000) await refreshCredentials()
    return credentials.accessToken
  }
  spclient = new Spclient({
    addresses: spclientCandidates(endpoints),
    deviceId,
    clientToken: credentials.clientToken,
    tokenProvider,
  })
  return {
    username: "",
    deviceId,
    get clientToken(): string { return credentials.clientToken },
    isAnonymous: true,
    spclient,
    accessToken: (): Promise<string> => tokenProvider(false),
    refresh: async (): Promise<void> => {
      await tokenProvider(true)
    },
  }
}

export interface DeviceLoginResult {
  username: string
  credentials: Bytes
  deviceId: string
  endpoints: SpotifyEndpoints
}

export async function accesspointDeviceLogin(accessToken: string, deviceId: string): Promise<DeviceLoginResult> {
  const endpoints: SpotifyEndpoints = await resolveEndpoints()
  const candidates: string[] = accesspointCandidates(endpoints)
  if (candidates.length === 0) throw new Error("apresolve: no accesspoint")
  let lastError: unknown = new Error("accesspoint login failed")
  for (const address of candidates) {
    try {
      const result = await accesspointLogin(address, accessToken, deviceId)
      return { username: result.username, credentials: result.credentials, deviceId, endpoints }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}
