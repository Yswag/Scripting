import { fetch } from "scripting"

export interface SpotifyEndpoints {
  accesspoint: string[]
  spclient: string[]
}

export async function resolveEndpoints(): Promise<SpotifyEndpoints> {
  const response = await fetch("https://apresolve.spotify.com/?type=accesspoint&type=spclient", {
    headers: { "User-Agent": "go-librespot/dev" },
    timeout: 30,
  })
  if (response.status !== 200) throw new Error("apresolve HTTP " + response.status)
  const json = (await response.json()) as { accesspoint?: string[]; spclient?: string[] }
  return { accesspoint: json.accesspoint ?? [], spclient: json.spclient ?? [] }
}

export function accesspointCandidates(endpoints: SpotifyEndpoints): string[] {
  const ordered: string[] = []
  for (const port of [443, 80]) {
    for (const address of endpoints.accesspoint) if (address.endsWith(":" + port) && !ordered.includes(address)) ordered.push(address)
  }
  for (const address of endpoints.accesspoint) if (!ordered.includes(address)) ordered.push(address)
  return ordered
}

export function pickAccesspoint(endpoints: SpotifyEndpoints): string {
  const candidates: string[] = accesspointCandidates(endpoints)
  if (candidates.length === 0) throw new Error("apresolve: no accesspoint")
  return candidates[0]
}

export function spclientCandidates(endpoints: SpotifyEndpoints): string[] {
  return endpoints.spclient.slice()
}

export function pickSpclient(endpoints: SpotifyEndpoints): string {
  if (endpoints.spclient.length === 0) throw new Error("apresolve: no spclient")
  return endpoints.spclient[0]
}
