import { fetch } from "scripting"

export const APPLE_MUSIC_URL = "https://music.apple.com"

const JS_URI = /\/((?:assets\/)?index[~-][^/"\s]+\.js)/
const TOKEN = /"(eyJ[A-Za-z0-9_\-]+\.eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+)"/

const EXPIRY_MARGIN = 86_400

export function isDeveloperTokenUsable(token: string, now: number = Date.now() / 1000): boolean {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")))
    return typeof payload.exp === "number" && payload.exp - EXPIRY_MARGIN > now
  } catch {
    return false
  }
}

export async function fetchDeveloperToken(): Promise<string> {
  const homepageResponse = await fetch(`${APPLE_MUSIC_URL}/`, { timeout: 30 })
  if (homepageResponse.status !== 200) throw new Error(`developer token: homepage HTTP ${homepageResponse.status}`)
  const homepage = await homepageResponse.text()
  const scriptMatch = JS_URI.exec(homepage)
  if (scriptMatch === null) throw new Error("developer token: web-player script not found")
  const scriptResponse = await fetch(new URL(scriptMatch[1], `${APPLE_MUSIC_URL}/`).href, { timeout: 60 })
  if (scriptResponse.status !== 200) throw new Error(`developer token: script HTTP ${scriptResponse.status}`)
  const script = await scriptResponse.text()
  const tokenMatch = TOKEN.exec(script)
  if (tokenMatch === null) throw new Error("developer token: token not found")
  return tokenMatch[1]
}
