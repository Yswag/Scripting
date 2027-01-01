import { discoverManualTunnelPort } from "./manual"
import type { TvRecord } from "./records"
import { openTvSession, type OpenTvSessionOptions, type TvSession } from "./session"

import { TvLinkCancelledError, TvRefusedError, TvTunnelPortError } from "../tv-errors"

export { TvLinkCancelledError, TvRefusedError, TvTunnelPortError }
export { probeTvLink, type TvLinkState } from "../tv-probe"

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
