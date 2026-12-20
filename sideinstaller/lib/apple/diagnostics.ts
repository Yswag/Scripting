// What the sign-in steps got from Apple, one JSON line each: step, outcome code, and which anisette
// host served it. Codes only — never an address, a password, a token, a code or a team id — because
// the whole point is that this file can be shown to someone else when a sign-in fails.
import { AnisetteNotProvisionedError } from "./anisette"
import { AppleHttpError, PortalError } from "./http"
import {
  AccountLockedError, CodeAttemptsExhaustedError, CodeRefusedError, GrandSlamError, NoCodeError,
  SignInExpiredError, SmsNotSentError, WrongVerificationCodeError,
} from "./grandslam"

/** `ok`, `reused`, `expired`, `locked`, `code refused`, `apple <code>`, `http <status>`… */
export type SignInOutcome = string

/** Kept below this before the oldest lines go, so the file stays small enough to read whole. */
export const LOG_KEEP_BYTES = 200_000
export const LOG_KEEP_LINES = 1_000

function fm(): any {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new Error("this build has no file access")
  return manager
}

export function logDirectory(): string {
  return `${fm().appGroupDocumentsDirectory}/SideInstaller`
}

export function signInLogPath(directory = logDirectory()): string {
  return `${directory}/sign-in.log`
}

/** An answer in a few words: Apple's code where there is one, never its message text. */
export function outcomeOf(error: unknown): SignInOutcome {
  if (error instanceof AccountLockedError) return "locked"
  if (error instanceof SignInExpiredError) return "expired"
  if (error instanceof CodeAttemptsExhaustedError) return "code attempts exhausted"
  if (error instanceof GrandSlamError || error instanceof PortalError) return `apple ${error.code}`
  if (error instanceof AppleHttpError) return `http ${error.status}`
  if (error instanceof AnisetteNotProvisionedError) return "anisette -45061"
  if (error instanceof Error && error.message.includes("-45061")) return "anisette -45061"
  if (error instanceof SmsNotSentError) return "sms not sent"
  if (error instanceof NoCodeError) return "no code can arrive"
  if (error instanceof WrongVerificationCodeError || error instanceof CodeRefusedError) return "code refused"
  return "error"
}

/** A server as the log names it: host only, no scheme and no path. */
export function logHost(server: string): string {
  return server.replace(/^https?:\/\//, "").replace(/\/+$/, "")
}

/** The file as it should be written: everything while it fits, then the last `keepLines`. */
export function trimLog(text: string, limitBytes = LOG_KEEP_BYTES, keepLines = LOG_KEEP_LINES): string {
  if (text.length <= limitBytes) return text
  const lines = text.split("\n").filter(line => line !== "")
  return `${lines.slice(Math.max(0, lines.length - keepLines)).join("\n")}\n`
}

/** Adds one line. Never throws: a log that breaks a sign-in is worse than no log. */
export function recordSignIn(
  step: string,
  outcome: SignInOutcome,
  server?: string,
  directory = logDirectory(),
): void {
  try {
    const manager = fm()
    if (manager.existsSync(directory) !== true) manager.createDirectorySync(directory, true)
    const path = signInLogPath(directory)
    const line = JSON.stringify({
      t: Math.floor(Date.now() / 1000),
      step,
      outcome,
      ...(server === undefined ? {} : { server: logHost(server) }),
    })
    const existing = manager.existsSync(path) === true ? String(manager.readAsStringSync(path) ?? "") : ""
    manager.writeAsStringSync(path, trimLog(`${existing}${line}\n`))
  } catch {
  }
}

/** The last `limit` lines, newest last, for a screen or a support request to show. */
export function recentSignInLines(limit = 50, directory = logDirectory()): string[] {
  try {
    const path = signInLogPath(directory)
    if (fm().existsSync(path) !== true) return []
    const lines = String(fm().readAsStringSync(path) ?? "").split("\n").filter(line => line !== "")
    return lines.slice(Math.max(0, lines.length - limit))
  } catch {
    return []
  }
}
