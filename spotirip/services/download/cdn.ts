import { resolveAudioStorage } from "../spotify"
import { bytesToHex } from "../spotify"
import type { AudioFileInfo, Bytes, ResolvedAudioStorage, SpotifySession } from "../spotify"
import type { AbortSignal } from "scripting"
import { writeBytes } from "./files"
import { fetchToFile, retryableStatus, retryDelayMs, sleep, throwIfAborted, type FetchStreamOutcome } from "./http"

export interface DownloadCiphertextOptions {
  session: SpotifySession
  file: AudioFileInfo
  urls: string[]
  partPath: string
  signal?: AbortSignal
  onNotice?: (message: string) => void
  onProgress?: (done: number, total: number) => void
}

const ATTEMPTS: number = 3

export function partPathFor(outputPath: string, fileId: Bytes, format: number): string {
  return outputPath + "." + bytesToHex(fileId).slice(0, 16) + "-" + format + ".part"
}

export async function downloadCiphertext(options: DownloadCiphertextOptions): Promise<number> {
  const partPath: string = options.partPath
  let urls: string[] = options.urls.slice()
  if (!FileManager.existsSync(partPath)) writeBytes(partPath, new Uint8Array(0))
  let lastError: unknown = null
  let refreshCount: number = 0
  let index: number = 0
  while (index < urls.length) {
    const url: string = urls[index]
    index += 1
    let attempts: number = 0
    while (attempts < ATTEMPTS) {
      throwIfAborted(options.signal)
      attempts += 1
      const resumeOffset: number = FileManager.statSync(partPath).size
      const headers: Record<string, string> = {}
      if (resumeOffset > 0) headers["Range"] = "bytes=" + resumeOffset + "-"
      let outcome: FetchStreamOutcome
      try {
        outcome = await fetchToFile(url, headers, partPath, resumeOffset, 60, options.signal, options.onProgress)
      } catch (error) {
        if (options.signal?.aborted === true) throw error
        lastError = error
        if (attempts < ATTEMPTS) await sleep(retryDelayMs(attempts), options.signal)
        continue
      }
      if (outcome.status === 416 && resumeOffset > 0) {
        writeBytes(partPath, new Uint8Array(0))
        attempts = 0
        continue
      }
      if (outcome.status === 206 && outcome.rangeStart !== resumeOffset) {
        writeBytes(partPath, new Uint8Array(0))
        attempts = 0
        continue
      }
      if (outcome.status === 403 && refreshCount === 0) {
        refreshCount += 1
        let resolved: ResolvedAudioStorage
        try {
          resolved = await resolveAudioStorage(options.session, options.file.fileId, options.file.format)
        } catch (error) {
          lastError = error
          break
        }
        if (resolved.cdnUrls.length === 0) {
          lastError = new Error("the renewed storage resolve response contains no CDN URL")
          break
        }
        urls = resolved.cdnUrls.slice()
        index = 0
        options.onNotice?.("CDN refused the URL; storage resolve renewed")
        break
      }
      if (outcome.status !== 200 && outcome.status !== 206) {
        lastError = new Error("CDN HTTP " + outcome.status)
        if (retryableStatus(outcome.status) && attempts < ATTEMPTS) {
          await sleep(retryDelayMs(attempts), options.signal)
          continue
        }
        break
      }
      return FileManager.statSync(partPath).size
    }
  }
  throw new Error("CDN download: " + (lastError instanceof Error ? lastError.message : String(lastError)))
}
