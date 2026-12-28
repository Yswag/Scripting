import { fetch } from "scripting"
import type { AbortSignal } from "scripting"
import type { Bytes } from "../spotify"

export interface FetchOutcome {
  status: number
  contentRange: string | null
  body: Bytes
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted === true) return Promise.reject(abortError())
  const duration: number = Math.max(0, ms)
  if (signal === undefined) {
    return new Promise<void>((resolve): void => { setTimeout(() => resolve(), duration) })
  }
  return new Promise<void>((resolve, reject): void => {
    const onAbort = (): void => {
      clearTimeout(timer)
      signal.removeEventListener("abort", onAbort)
      reject(abortError())
    }
    const timer = setTimeout((): void => {
      signal.removeEventListener("abort", onAbort)
      resolve()
    }, duration)
    signal.addEventListener("abort", onAbort)
  })
}

export function abortError(): Error {
  const error = new Error("aborted")
  error.name = "AbortError"
  return error
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError"
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted === true) throw abortError()
}

export function retryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

export function retryDelayMs(attempt: number): number {
  return attempt * 500 + Math.random() * 450
}

export async function fetchWithRetry(url: string, headers: Record<string, string> = {}, attempts: number = 3, timeoutSeconds: number = 60, signal?: AbortSignal): Promise<FetchOutcome> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    throwIfAborted(signal)
    if (attempt > 0) {
      await sleep(retryDelayMs(attempt), signal)
      throwIfAborted(signal)
    }
    let response
    try {
      response = await fetch(url, { headers, timeout: timeoutSeconds, signal })
    } catch (error) {
      lastError = error
      continue
    }
    const status: number = response.status
    if (status === 200 || status === 206) {
      try {
        const body: Bytes = new Uint8Array(await response.arrayBuffer())
        return { status, contentRange: response.headers.get("Content-Range"), body }
      } catch (error) {
        lastError = error
        continue
      }
    }
    lastError = new Error("HTTP " + status)
    if (retryableStatus(status) && attempt < attempts - 1) continue
    return { status, contentRange: response.headers.get("Content-Range"), body: new Uint8Array(0) }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

export interface FetchStreamOutcome {
  status: number
  contentRange: string | null
  rangeStart: number
  bytes: number
}

function rangeStartOf(value: string | null): number {
  if (value === null) return -1
  const match: RegExpExecArray | null = /^bytes (\d+)-/.exec(value)
  return match === null ? -1 : parseInt(match[1], 10)
}

function rangeTotalOf(value: string | null): number {
  if (value === null) return 0
  const match: RegExpExecArray | null = /\/(\d+)$/.exec(value)
  if (match === null) return 0
  const parsed: number = parseInt(match[1], 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function contentLengthOf(value: string | null): number {
  if (value === null) return 0
  const parsed: number = parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

export async function fetchToFile(
  url: string,
  headers: Record<string, string>,
  path: string,
  expectedRangeStart: number,
  timeoutSeconds: number = 60,
  signal?: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<FetchStreamOutcome> {
  throwIfAborted(signal)
  const response = await fetch(url, { headers, timeout: timeoutSeconds, signal })
  const status: number = response.status
  const contentRange: string | null = response.headers.get("Content-Range")
  const rangeStart: number = rangeStartOf(contentRange)
  if (status !== 200 && status !== 206) return { status, contentRange, rangeStart, bytes: 0 }
  if (status === 206 && rangeStart !== expectedRangeStart) return { status, contentRange, rangeStart, bytes: 0 }
  const baseOffset: number = status === 206 ? expectedRangeStart : 0
  const contentLength: number = contentLengthOf(response.headers.get("Content-Length"))
  const totalFromRange: number = rangeTotalOf(contentRange)
  const totalBytes: number = totalFromRange > 0 ? totalFromRange : (contentLength > 0 ? baseOffset + contentLength : 0)
  const reader = response.dataStream.getReader()
  const file = FileEntity.openForMode(path, status === 206 ? "a" : "w")
  let bytes = 0
  let lastReportAt: number = 0
  if (onProgress !== undefined && totalBytes > 0) {
    lastReportAt = Date.now()
    onProgress(baseOffset, totalBytes)
  }
  try {
    while (true) {
      throwIfAborted(signal)
      const chunk = await reader.read()
      if (chunk.done === true) break
      const value = chunk.value
      if (value !== undefined && value.size > 0) {
        file.write(value)
        bytes += value.size
        if (onProgress !== undefined) {
          const now: number = Date.now()
          if (now - lastReportAt >= 100) {
            lastReportAt = now
            onProgress(baseOffset + bytes, totalBytes)
          }
        }
      }
    }
    if (onProgress !== undefined) {
      const finalDone: number = baseOffset + bytes
      onProgress(finalDone, totalBytes > 0 ? totalBytes : finalDone)
    }
  } finally {
    try { reader.releaseLock() } catch {}
    file.close()
  }
  return { status, contentRange, rangeStart, bytes }
}
