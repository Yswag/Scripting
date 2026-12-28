import { fetch } from "scripting"
import { bytesToHex, hmacSha1, randomBytes } from "./crypto"

export const BROWSER_USER_AGENT: string = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

const OPEN_URL: string = "https://open.spotify.com/"
const CDN_PREFIX: string = "https://open.spotifycdn.com/cdn/build/web-player/"
const TOKEN_URL: string = "https://open.spotify.com/api/token"
const CLIENT_TOKEN_URL: string = "https://clienttoken.spotify.com/v1/clienttoken"
const CACHE_DIRECTORY: string = `${FileManager.appGroupDocumentsDirectory}/SpotiRip/cache`
const CACHE_PATH: string = `${CACHE_DIRECTORY}/webplayer.json`

const FALLBACK_HASHES: Record<string, string> = {
  searchTracks: "b02683192a98dde7966b5e6655a79eeb62713eab703eda9902c932818dd52751",
  searchAlbums: "202cb3305e31e5a0767ba7925f28bd728cf8f8b0217e6da43909056071cd70e9",
  searchArtists: "7bf95d754fdbe32c8b161fbbe54d1ae50974900df4dce4c8f1afcbcad153224d",
  searchPlaylists: "d520014e748f9ea44f7707d8df1819867ac1205e8b7f3e28f22fe5fc858921b1",
  searchPodcasts: "0195d9f61b43606d490bca64c3456e3593528cea6cc05c7e822c7c42beed0f4e",
  searchFullEpisodes: "397a4e93a21d140d088cfd26641133c5146a2f5f08e420654868153e720f5571",
  searchSuggestions: "384b40abf8539c17d0627bc004f87b92b98bead65ff7173f68895633c66b1c06",
  searchDesktop: "dd4baf2c2759133c5422531bda654eadd8363589991778e0496abb8b9d9a40bc",
}

export interface WebCredentials {
  accessToken: string
  clientToken: string
  clientVersion: string
  expiresAt: number
}

interface PlayerData {
  buildVersion: string
  clientVersion: string
  totpSecret: string
  totpVersion: number
  hashes: Record<string, string>
  deviceId: string
}

let playerData: PlayerData | null = null
let playerDataLoading: Promise<PlayerData | null> | null = null
let credentials: WebCredentials | null = null
let credentialsLoading: Promise<WebCredentials> | null = null

function readCacheFile(): PlayerData | null {
  try {
    if (!FileManager.existsSync(CACHE_PATH)) return null
    const parsed = JSON.parse(FileManager.readAsStringSync(CACHE_PATH)) as Partial<PlayerData>
    if (typeof parsed.buildVersion !== "string" || typeof parsed.clientVersion !== "string" || typeof parsed.totpSecret !== "string") return null
    if (typeof parsed.totpVersion !== "number" || parsed.hashes === null || typeof parsed.hashes !== "object") return null
    return {
      buildVersion: parsed.buildVersion,
      clientVersion: parsed.clientVersion,
      totpSecret: parsed.totpSecret,
      totpVersion: parsed.totpVersion,
      hashes: parsed.hashes as Record<string, string>,
      deviceId: typeof parsed.deviceId === "string" && parsed.deviceId !== "" ? parsed.deviceId : bytesToHex(randomBytes(16)),
    }
  } catch {
    return null
  }
}

function saveCacheFile(data: PlayerData): void {
  try {
    FileManager.createDirectorySync(CACHE_DIRECTORY, true)
    FileManager.writeAsStringSync(CACHE_PATH, JSON.stringify(data))
  } catch {}
}

async function fetchHtml(): Promise<string> {
  const response = await fetch(OPEN_URL, { headers: { "User-Agent": BROWSER_USER_AGENT, "Accept": "text/html" }, timeout: 30 })
  if (response.status !== 200) throw new Error("web player page HTTP " + response.status)
  return await response.text()
}

function parseConfig(html: string): { clientVersion: string; buildVersion: string } {
  const tag = '<script id="appServerConfig" type="text/plain">'
  const start: number = html.indexOf(tag)
  if (start < 0) throw new Error("web player config not found")
  const rest: string = html.slice(start + tag.length)
  const end: number = rest.indexOf("</script>")
  const raw = JSON.parse(Buffer.from(rest.slice(0, end), "base64").toString("utf8")) as Record<string, unknown>
  return { clientVersion: String(raw.clientVersion ?? ""), buildVersion: String(raw.buildVersion ?? "") }
}

function findWebPlayerBundle(html: string): string {
  const pattern = /["'](https?:\/\/[^"']+\.js(?:\?[^"']*)?)["']/g
  let found = ""
  let match: RegExpExecArray | null = pattern.exec(html)
  while (match !== null) {
    if (match[1].startsWith(CDN_PREFIX) && /\/web-player\.[0-9a-f]+\.js$/.test(match[1])) found = match[1]
    match = pattern.exec(html)
  }
  if (found === "") throw new Error("web player bundle link not found")
  return found
}

function extractQueryHashes(source: string): Record<string, string> {
  const result: Record<string, string> = {}
  const pattern = /"([^"]+)",\s*"(?:query|mutation)",\s*"([^"]+)"/g
  let match: RegExpExecArray | null = pattern.exec(source)
  while (match !== null) {
    result[match[1]] = match[2]
    match = pattern.exec(source)
  }
  return result
}

function extractTotp(source: string): { secret: string; version: number } | null {
  const pattern = /secret\s*:\s*(["'])(.*?)\1\s*,?\s*version\s*:\s*(\d+)/g
  let best: { secret: string; version: number } | null = null
  let match: RegExpExecArray | null = pattern.exec(source)
  while (match !== null) {
    const version: number = parseInt(match[3], 10)
    if (best === null || version > best.version) best = { secret: match[2], version }
    match = pattern.exec(source)
  }
  return best
}

function parseChunkMap(text: string): Map<string, string> {
  const map: Map<string, string> = new Map<string, string>()
  const pattern = /(\d+):"([^"]+)"/g
  let match: RegExpExecArray | null = pattern.exec(text)
  while (match !== null) {
    map.set(match[1], match[2])
    match = pattern.exec(text)
  }
  return map
}

function searchChunkUrl(source: string): string {
  const loader = /\.u\s*=\s*(?:[\w$]+\s*=>|function\s*\()/.exec(source)
  const pattern = /\{\d+:"[^"]+"(?:,\d+:"[^"]+")*\}/g
  pattern.lastIndex = loader === null ? 0 : loader.index + loader[0].length
  const found: string[] = []
  let match: RegExpExecArray | null = pattern.exec(source)
  while (match !== null && found.length < 2) {
    found.push(match[0])
    match = pattern.exec(source)
  }
  if (found.length < 2) return ""
  const maps: Map<string, string>[] = found.map(parseChunkMap)
  const score = (map: Map<string, string>): number => {
    let count = 0
    for (const value of map.values()) if (/^[0-9a-f]{8,}$/.test(value)) count += 1
    return count
  }
  const hashes = score(maps[0]) >= score(maps[1]) ? maps[0] : maps[1]
  const names = hashes === maps[0] ? maps[1] : maps[0]
  for (const entry of hashes) {
    const name: string = names.get(entry[0]) ?? ""
    if (name.includes("routes-search") && entry[1] !== "") return CDN_PREFIX + name + "." + entry[1] + ".js"
  }
  return ""
}

async function discoverPlayerData(): Promise<PlayerData> {
  const html: string = await fetchHtml()
  const config = parseConfig(html)
  const cached: PlayerData | null = readCacheFile()
  if (cached !== null && cached.buildVersion === config.buildVersion && Object.keys(cached.hashes).length > 0) {
    cached.clientVersion = config.clientVersion
    return cached
  }
  const bundleUrl: string = findWebPlayerBundle(html)
  const bundle = await fetch(bundleUrl, { headers: { "User-Agent": BROWSER_USER_AGENT }, timeout: 60 })
  if (bundle.status !== 200) throw new Error("web player bundle HTTP " + bundle.status)
  const source: string = await bundle.text()
  const totp = extractTotp(source)
  if (totp === null) throw new Error("web player TOTP secret not found")
  const hashes: Record<string, string> = extractQueryHashes(source)
  const chunk: string = searchChunkUrl(source)
  if (chunk !== "") {
    try {
      const chunkResponse = await fetch(chunk, { headers: { "User-Agent": BROWSER_USER_AGENT }, timeout: 60 })
      if (chunkResponse.status === 200) {
        const chunkHashes = extractQueryHashes(await chunkResponse.text())
        for (const key of Object.keys(chunkHashes)) hashes[key] = chunkHashes[key]
      }
    } catch {}
  }
  const data: PlayerData = {
    buildVersion: config.buildVersion,
    clientVersion: config.clientVersion,
    totpSecret: totp.secret,
    totpVersion: totp.version,
    hashes,
    deviceId: cached !== null ? cached.deviceId : bytesToHex(randomBytes(16)),
  }
  saveCacheFile(data)
  return data
}

async function ensurePlayerData(forceRefresh: boolean = false): Promise<PlayerData | null> {
  if (!forceRefresh && playerData !== null) return playerData
  if (!forceRefresh) {
    const cached: PlayerData | null = readCacheFile()
    if (cached !== null && Object.keys(cached.hashes).length > 0) {
      playerData = cached
      return playerData
    }
  }
  if (playerDataLoading !== null) return playerDataLoading
  const pending: Promise<PlayerData | null> = discoverPlayerData()
    .then((discovered: PlayerData): PlayerData => {
      playerData = discovered
      return discovered
    })
    .catch((): PlayerData | null => {
      const cached: PlayerData | null = readCacheFile()
      if (cached !== null && Object.keys(cached.hashes).length > 0) {
        playerData = cached
        return cached
      }
      return playerData
    })
    .finally((): void => {
      if (playerDataLoading === pending) playerDataLoading = null
    })
  playerDataLoading = pending
  return pending
}

export function invalidateWebPlayer(): void {
  playerData = null
  playerDataLoading = null
  credentials = null
  credentialsLoading = null
  try {
    if (FileManager.existsSync(CACHE_PATH)) FileManager.removeSync(CACHE_PATH)
  } catch {}
}

export async function queryHash(name: string): Promise<string> {
  let data: PlayerData | null = await ensurePlayerData(false)
  let discovered: string | undefined = data !== null ? data.hashes[name] : undefined
  if (discovered !== undefined && discovered !== "") return discovered
  data = await ensurePlayerData(true)
  discovered = data !== null ? data.hashes[name] : undefined
  if (discovered !== undefined && discovered !== "") return discovered
  const fallback: string | undefined = FALLBACK_HASHES[name]
  if (fallback !== undefined) return fallback
  if (data === null) throw new Error("web player data unavailable")
  throw new Error("pathfinder: unknown operation " + name)
}

function totpCode(secret: string): string {
  const decoded: string = Array.from(secret).map((character: string, index: number): string => String(character.charCodeAt(0) ^ (index % 33 + 9))).join("")
  const secretBytes = new TextEncoder().encode(decoded)
  const counter: Uint8Array = new Uint8Array(8)
  let value: number = Math.floor(Date.now() / 1000 / 30)
  for (let index = 7; index >= 0; index -= 1) {
    counter[index] = value % 256
    value = Math.floor(value / 256)
  }
  const digest = hmacSha1(secretBytes as never, counter as never) as unknown as Uint8Array
  const offset: number = digest[digest.length - 1] & 0x0f
  const code: number = (((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3]) % 1000000
  return String(code).padStart(6, "0")
}

export async function webPlayerCredentials(forceNew: boolean = false): Promise<WebCredentials> {
  if (!forceNew && credentials !== null && Date.now() < credentials.expiresAt - 60000) return credentials
  if (!forceNew && credentialsLoading !== null) return credentialsLoading
  const pending: Promise<WebCredentials> = (async (): Promise<WebCredentials> => {
    const data: PlayerData | null = await ensurePlayerData(false)
    if (data === null) throw new Error("web player data unavailable")
    const code: string = totpCode(data.totpSecret)
    const tokenUrl: string =
      TOKEN_URL + "?reason=init&productType=web-player&totp=" + code + "&totpServer=" + code + "&totpVer=" + data.totpVersion
    const tokenResponse = await fetch(tokenUrl, {
      headers: { "User-Agent": BROWSER_USER_AGENT, "Accept": "application/json", "Origin": "https://open.spotify.com", "Referer": "https://open.spotify.com/" },
      timeout: 30,
    })
    if (tokenResponse.status !== 200) throw new Error("web player token HTTP " + tokenResponse.status)
    const tokenJson = JSON.parse(await tokenResponse.text()) as Record<string, unknown>
    const accessToken: string = String(tokenJson.accessToken ?? "")
    const clientId: string = String(tokenJson.clientId ?? "")
    const expiresAt: number = typeof tokenJson.accessTokenExpirationTimestampMs === "number" ? tokenJson.accessTokenExpirationTimestampMs : Date.now() + 3600000
    if (accessToken === "" || clientId === "") throw new Error("web player token response is incomplete")
    const clientTokenResponse = await fetch(CLIENT_TOKEN_URL, {
      method: "POST",
      headers: { "Accept": "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_data: {
          client_version: data.clientVersion,
          client_id: clientId,
          js_sdk_data: {
            device_brand: "unknown",
            device_model: "unknown",
            os: "Mac OS X",
            os_version: "10.15.7",
            device_id: data.deviceId,
            device_type: "computer",
          },
        },
      }),
      timeout: 30,
    })
    if (clientTokenResponse.status !== 200) throw new Error("client token HTTP " + clientTokenResponse.status)
    const clientTokenJson = JSON.parse(await clientTokenResponse.text()) as { granted_token?: { token?: string } }
    const clientToken: string = clientTokenJson.granted_token?.token ?? ""
    if (clientToken === "") throw new Error("client token response is incomplete")
    saveCacheFile(data)
    credentials = { accessToken, clientToken, clientVersion: data.clientVersion, expiresAt }
    return credentials
  })().finally((): void => {
    if (credentialsLoading === pending) credentialsLoading = null
  })
  credentialsLoading = pending
  return pending
}

export function webPlayerHeaders(cred: WebCredentials): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Accept": "application/json",
    "Authorization": "Bearer " + cred.accessToken,
    "Client-Token": cred.clientToken,
    "spotify-app-version": cred.clientVersion,
    "app-platform": "WebPlayer",
    "Origin": "https://open.spotify.com",
    "Referer": "https://open.spotify.com/",
    "Accept-Language": "en",
    "User-Agent": BROWSER_USER_AGENT,
  }
}

export async function anonymousDeviceId(): Promise<string> {
  const data: PlayerData | null = await ensurePlayerData()
  return data !== null ? data.deviceId : bytesToHex(randomBytes(16))
}
