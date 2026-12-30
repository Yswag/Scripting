import { discoverTvAt } from "./discovery"
import { discoverManualTunnelPort } from "./manual"
import type { TvRecord } from "./records"
import { probeTvPort } from "./scan"
import { openTvSession, TV_TUNNEL_PORT, type OpenTvSessionOptions, type TvSession } from "./session"

export type TvLinkState = "active" | "off" | "unknown"

export class TvTunnelPortError extends Error {
  constructor(readonly ip: string) {
    super(`Apple TV tunnel port not found at ${ip}`)
  }
}

export class TvRefusedError extends Error {
  constructor(readonly ip: string) {
    super(`Apple TV at ${ip} closed the connection`)
  }
}

export class TvLinkCancelledError extends Error {}

const SCAN_LIMIT_MS = 20_000

export interface OpenTvLinkOptions extends OpenTvSessionOptions {
  isCancelled?: () => boolean
}

export async function openTvLink(tv: TvRecord, options: OpenTvLinkOptions = {}): Promise<TvSession> {
  if (!tv.manual) return openTvSession(tv, options)
  if (tv.ip === null) throw new Error("Apple TV: the pairing record has no address")
  const found = await discoverManualTunnelPort(tv.ip, { isCancelled: options.isCancelled, scanLimitMs: SCAN_LIMIT_MS })
  if (found.kind === "cancelled") throw new TvLinkCancelledError()
  if (found.kind === "refused") throw new TvRefusedError(tv.ip)
  if (found.kind !== "found") throw new TvTunnelPortError(tv.ip)
  options.onStep?.(`Apple TV tunnel port ${found.port}`)
  return openTvSession({ ...tv, port: found.port }, options)
}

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
