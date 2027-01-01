export class AppleHttpError extends Error {
  constructor(readonly status: number, readonly url: string, readonly detail = "") {
    super(`HTTP ${status} for ${url}${detail ? ": " + detail : ""}`)
  }
}

/**
 * GrandSlam's `Status.ec` / `Status.em`, plus which half of the exchange refused it.
 *
 * The stage matters: `init` is answered from the account and `complete` is where the password
 * proof is checked, so the same code means "check the address" or "check the password" depending
 * on where it came from.
 */
export class GrandSlamError extends Error {
  constructor(readonly code: number, readonly detail: string, readonly stage = "") {
    super(`Apple rejected the request (${code})${stage === "" ? "" : ` (${stage})`}: ${detail}`)
  }
}

export const SESSION_EXPIRED_CODE = 1100

/** The developer portal's top-level `resultCode` / `resultString` / `userString`. */
export class PortalError extends Error {
  constructor(readonly code: number, readonly userString: string) {
    super(`Apple developer portal error ${code}: ${userString}`)
  }
}

/** The server is not provisioned with this identity (ADI error -45061). */
export class AnisetteNotProvisionedError extends Error {}

/**
 * Apple's answers that mean the machine identity itself is the problem: -22410 ("could not be
 * completed"), -45061 (provisioned with another ADI library), -80045 / -80046 (an Android-library
 * identity, which Apple refuses at the token request), and -23782 (the old Mac a macOS-library
 * server names). A new identity through the same server is the fix; more codes, another password
 * or another server are not.
 */
const STALE_IDENTITY_CODES = [-22410, -45061, -80045, -80046, -23782]

export function isStaleAnisette(error: unknown): boolean {
  if (error instanceof AnisetteNotProvisionedError) return true
  if (error instanceof GrandSlamError) return STALE_IDENTITY_CODES.includes(error.code)
  return false
}
