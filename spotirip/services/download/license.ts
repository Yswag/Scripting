import { INTERACTIVITY_DOWNLOAD, INTERACTIVITY_INTERACTIVE, PlayPlayStatusError, requestAudioLicense } from "../spotify"
import type { Bytes, ExtendedAudioFileInfo, SpotifySession } from "../spotify"
import { audioDescription } from "./candidates"

export interface LicenseChoice {
  entry: ExtendedAudioFileInfo
  license: Bytes
  tried: string[]
}

export interface SelectLicenseOptions {
  allowFallback: boolean
  start?: number
  streaming?: boolean
}

function licenseStatus(error: unknown): number {
  return error instanceof PlayPlayStatusError ? error.statusCode : 0
}

let streamingLicense: boolean = false

interface LicenseAttempt {
  license: Bytes | null
  error: unknown
}

async function attemptLicense(session: SpotifySession, fileId: Bytes, interactivity: number): Promise<LicenseAttempt> {
  try {
    return { license: await requestAudioLicense(session, fileId, { interactivity }), error: null }
  } catch (error) {
    return { license: null, error }
  }
}

export async function acquireLicense(session: SpotifySession, fileId: Bytes, preferStreaming: boolean = false): Promise<Bytes> {
  const streamingFirst: boolean = preferStreaming || streamingLicense
  const modes: number[] = streamingFirst
    ? [INTERACTIVITY_INTERACTIVE, INTERACTIVITY_DOWNLOAD]
    : [INTERACTIVITY_DOWNLOAD, INTERACTIVITY_INTERACTIVE]
  const first: LicenseAttempt = await attemptLicense(session, fileId, modes[0])
  if (first.license !== null) return first.license
  if (streamingFirst && licenseStatus(first.error) !== 403) throw first.error
  const second: LicenseAttempt = await attemptLicense(session, fileId, modes[1])
  if (second.license !== null) {
    streamingLicense = !streamingFirst
    return second.license
  }
  const [download, streaming]: LicenseAttempt[] = streamingFirst ? [second, first] : [first, second]
  throw licenseStatus(download.error) === 429 && licenseStatus(streaming.error) === 403 ? download.error : streaming.error
}

function refusedAlternativeMessage(candidates: ExtendedAudioFileInfo[], start: number, refused: string): string {
  const alternatives: string[] = candidates.slice(start + 1).map(audioDescription)
  if (alternatives.length === 0) return "Spotify refused " + refused + " for this track and no other supported format is available"
  return "Spotify refused " + refused + " for this track; available alternatives: " + alternatives.join(", ")
}

export async function selectAudioLicense(session: SpotifySession, candidates: ExtendedAudioFileInfo[], options: SelectLicenseOptions): Promise<LicenseChoice> {
  const start: number = options.start ?? 0
  const tried: string[] = []
  for (let index = start; index < candidates.length; index += 1) {
    const candidate: ExtendedAudioFileInfo = candidates[index]
    try {
      const license: Bytes = await acquireLicense(session, candidate.file.fileId, options.streaming === true)
      return { entry: candidate, license, tried }
    } catch (error) {
      tried.push(audioDescription(candidate))
      const status: number = licenseStatus(error)
      if (status === 429) {
        const detail: string = error instanceof Error ? error.message : String(error)
        throw new Error("Spotify is rate limiting this account: " + detail)
      }
      if (status !== 403) throw error
      if (!options.allowFallback) throw new Error(refusedAlternativeMessage(candidates, start, tried[0]))
    }
  }
  if (tried.length === 0) throw new Error("no audio candidate is available")
  throw new Error("Spotify refused the license for every available format (" + tried.join(", ") + ")")
}
