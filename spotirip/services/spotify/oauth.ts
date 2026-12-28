import { fetch } from "scripting"
import { CLIENT_ID_HEX } from "./constants"

const DEVICE_AUTHORIZE_URL = "https://accounts.spotify.com/oauth2/device/authorize"
const TOKEN_URL = "https://accounts.spotify.com/api/token"

const SCOPES: string[] = [
  "app-remote-control",
  "playlist-modify",
  "playlist-modify-private",
  "playlist-modify-public",
  "playlist-read",
  "playlist-read-collaborative",
  "playlist-read-private",
  "streaming",
  "ugc-image-upload",
  "user-follow-modify",
  "user-follow-read",
  "user-library-modify",
  "user-library-read",
  "user-modify",
  "user-modify-playback-state",
  "user-modify-private",
  "user-personalized",
  "user-read-birthdate",
  "user-read-currently-playing",
  "user-read-email",
  "user-read-play-history",
  "user-read-playback-position",
  "user-read-playback-state",
  "user-read-private",
  "user-read-recently-played",
  "user-top-read",
]

export interface DeviceCode {
  deviceCode: string
  userCode: string
  verificationUrl: string
  verificationUrlComplete: string
  expiresAt: number
  interval: number
}

export interface DeviceToken {
  accessToken: string
  username: string
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

function formValue(value: string): string {
  return encodeURIComponent(value)
}

export async function requestDeviceCode(): Promise<DeviceCode> {
  const body = "client_id=" + formValue(CLIENT_ID_HEX) + "&scope=" + formValue(SCOPES.join(" "))
  const response = await fetch(DEVICE_AUTHORIZE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json" },
    body,
    timeout: 30,
  })
  if (response.status !== 200) throw new Error("spotify oauth device request HTTP " + response.status + ": " + (await response.text()).slice(0, 200))
  const json = (await response.json()) as Record<string, unknown>
  const verification: string = typeof json.verification_uri === "string" ? json.verification_uri : ""
  const complete: string = typeof json.verification_uri_complete === "string" && json.verification_uri_complete !== "" ? json.verification_uri_complete : verification
  return {
    deviceCode: String(json.device_code ?? ""),
    userCode: String(json.user_code ?? ""),
    verificationUrl: verification,
    verificationUrlComplete: complete,
    expiresAt: Date.now() + Number(json.expires_in ?? 600) * 1000,
    interval: Math.max(1, Number(json.interval ?? 5)),
  }
}

export async function pollDeviceToken(device: DeviceCode, onPending?: () => void): Promise<DeviceToken> {
  let interval: number = device.interval
  while (Date.now() < device.expiresAt) {
    const body =
      "grant_type=" +
      formValue("urn:ietf:params:oauth:grant-type:device_code") +
      "&device_code=" +
      formValue(device.deviceCode) +
      "&client_id=" +
      formValue(CLIENT_ID_HEX)
    let response
    try {
      response = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json" },
        body,
        timeout: 30,
      })
    } catch {
      await sleep(interval * 1000)
      continue
    }
    let raw: string = ""
    try {
      raw = await response.text()
    } catch {}
    let json: Record<string, unknown> = {}
    try {
      const parsed: unknown = JSON.parse(raw)
      if (parsed !== null && typeof parsed === "object") json = parsed as Record<string, unknown>
    } catch {}
    if (response.status === 200 && typeof json.access_token === "string") {
      return {
        accessToken: json.access_token,
        username: typeof json.username === "string" ? json.username : "",
      }
    }
    const error: string = typeof json.error === "string" ? json.error : ""
    if (error === "authorization_pending") {
      onPending?.()
      await sleep(interval * 1000)
      continue
    }
    if (error === "slow_down") {
      interval += 5
      await sleep(interval * 1000)
      continue
    }
    if (response.status >= 500 || response.status === 429) {
      await sleep(interval * 1000)
      continue
    }
    const detail: string = raw === "" ? "" : " " + raw.slice(0, 120)
    throw new Error("spotify oauth device token: " + (error === "" ? "HTTP " + response.status : error) + detail)
  }
  throw new Error("spotify oauth device code expired")
}
