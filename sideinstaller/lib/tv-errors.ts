import { StepError } from "./step-error"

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

export function tvLinkFailure(error: unknown): unknown {
  if (error instanceof TvTunnelPortError) return new StepError("install.tvTunnelNotFound", { ip: error.ip })
  if (error instanceof TvRefusedError) return new StepError("install.tvRefused", { ip: error.ip })
  return error
}
