import { randomBytes, toHex } from "../encoding"
import { fetchPlistDict } from "../http"
import { encodePlist, isPlistDict } from "../plist"

const DEVICE_USER_AGENT = "AppleMusic/4.9.6"
const DEVICE_CLIENT_INFO = "<Pixel 8> <Android;14;UQ1A.240205.004> <com.apple.AuthKit/1 (com.apple.android.music/4.9.6)>"
const DEVICE_APP_NAME = "Music"
const LOOKUP_URL = "https://gsa.apple.com/grandslam/GsService2/lookup"

export interface AdiDevice {
  UUID: string
  clientInfo: string
  identifier: string
  localUUID: string
}

export function createAdiDevice(): AdiDevice {
  return {
    UUID: (globalThis as any).crypto.randomUUID().toUpperCase(),
    clientInfo: DEVICE_CLIENT_INFO,
    identifier: toHex(randomBytes(8)),
    localUUID: toHex(randomBytes(32)).toUpperCase(),
  }
}

function deviceHeaders(device: AdiDevice): Record<string, string> {
  return {
    "User-Agent": DEVICE_USER_AGENT,
    "Content-Type": "application/x-www-form-urlencoded",
    "X-Mme-Device-Id": device.UUID,
    "X-Apple-I-MD-LU": device.localUUID,
    "X-MMe-Client-Info": device.clientInfo,
    "X-Apple-Client-App-Name": DEVICE_APP_NAME,
    "X-Apple-I-Client-Time": new Date().toISOString().slice(0, 19) + "Z",
    "X-Apple-I-TimeZone": "UTC",
    "X-Apple-Locale": "en_US",
  }
}

export async function requestProvisioningStart(device: AdiDevice): Promise<string> {
  const headers = deviceHeaders(device)
  const lookup = await fetchPlistDict(LOOKUP_URL, "adi: lookup", { headers })
  if (!isPlistDict(lookup.urls)) throw new Error("adi: lookup reply malformed")
  const midStart = lookup.urls.midStartProvisioning
  if (typeof midStart !== "string") throw new Error("adi: lookup has no midStartProvisioning")
  const start = await fetchPlistDict(midStart, "adi: midStart", {
    method: "POST",
    headers,
    body: encodePlist({ Header: {}, Request: {} }),
  })
  if (!isPlistDict(start.Response) || !isPlistDict(start.Response.Status)) {
    throw new Error("adi: midStart reply malformed")
  }
  if (start.Response.Status.ec !== 0) throw new Error(`adi: midStart ec=${String(start.Response.Status.ec)}`)
  const spim = start.Response.spim
  if (typeof spim !== "string") throw new Error("adi: midStart gave no spim")
  return spim
}
