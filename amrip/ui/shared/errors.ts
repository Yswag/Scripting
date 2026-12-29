import { strings, type Strings } from "../i18n"

type Reason = Exclude<keyof Strings["errors"], "launch" | "other">

const RULES: Array<[RegExp, Reason]> = [
  [/^output: /, "output"],
  [/^mp4: part workers unavailable/, "engine"],
  [/^mp4: part p/, "decrypt"],
  [/offline|not connected to the internet|network connection was lost|cannot find host|could not connect|-1009|-1005|-1004|-1003/i, "offline"],
  [/timed? ?out|timeout|did not answer|-1001/i, "timeout"],
  [/no space|disk full|out of space|ENOSPC/i, "storage"],
  [/not logged in|HTTP 40[13]\b|belongs to another device|account changed/i, "session"],
  [/HTTP 429\b/i, "tooMany"],
  [/HTTP 5\d\d\b/i, "busy"],
  [/no songs or music videos found/i, "isrc"],
  [/unavailable in this storefront|not found|HTTP 404\b/i, "region"],
  [/apple music (url|track id)|invalid isrc/i, "link"],
  [/^hls: no .+ audio variant/, "quality"],
  [/no HLS playlist|no track key|fps |did not include the requested song|no compatible/i, "audio"],
  [/short read|request failed|ended early/i, "interrupted"],
]

const CJK = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/

export class DisplayError extends Error {}

function reasonOf(message: string): Reason | null {
  return RULES.find(([pattern]) => pattern.test(message))?.[1] ?? null
}

export function isConnectionProblem(error: Error): boolean {
  const reason = reasonOf(error.message)
  return reason === "offline" || reason === "timeout"
}

export function explain(message: string): string {
  const errors = strings().errors
  const reason = reasonOf(message)
  if (reason !== null) return errors[reason]
  return CJK.test(message) ? message : errors.other(message)
}

export function explainError(error: unknown): string {
  if (error instanceof DisplayError) return error.message
  return explain(error instanceof Error ? error.message : String(error))
}
