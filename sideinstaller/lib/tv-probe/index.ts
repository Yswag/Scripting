import type { TvRecord } from "../tv-state"
import { discoverTvAt } from "./discovery"
import { probeTvPort, TV_TUNNEL_PORT } from "./port"

export * from "./discovery"
export * from "./port"

export type TvLinkState = "active" | "off" | "unknown"

export async function probeTvLink(tv: TvRecord, timeoutMs = 1500): Promise<TvLinkState> {
  if (tv.ip === null) return "unknown"
  if (!tv.manual) {
    const probe = await probeTvPort(tv.ip, tv.port ?? TV_TUNNEL_PORT, timeoutMs)
    return probe?.kind === "tunnel" ? "active" : "off"
  }
  const announced = await discoverTvAt(tv.ip, Math.min(timeoutMs, 800)).catch(() => [])
  const service = announced.find(entry => entry.kind === "tunnel" && entry.port > 0)
  if (service === undefined) return "off"
  const probe = await probeTvPort(tv.ip, service.port, timeoutMs)
  return probe?.kind === "tunnel" ? "active" : "off"
}
