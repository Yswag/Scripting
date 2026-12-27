import { fetch, type AbortSignal } from "scripting"
import { sleep, throwIfAborted } from "./async"
import type { Bytes } from "./encoding"
import { isPlistDict, parseXmlPlist, type PlistValue } from "./plist"

const ATTEMPTS = 3
const BACKOFF_MS = [500, 1000]

export interface FetchOptions {
  headers?: Record<string, string>
  timeout?: number
  signal?: AbortSignal
}

export interface FetchBytesOptions extends FetchOptions {
  expectedLength?: number
}

export class HttpError extends Error {
  readonly status: number
  readonly url: string

  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${new URL(url).hostname}${new URL(url).pathname}`)
    this.name = "HttpError"
    this.status = status
    this.url = url
  }
}

export function retryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

async function withRetry<T>(url: string, options: FetchOptions, read: (response: any) => Promise<T>): Promise<T> {
  let lastError: unknown = null
  const signal = options.signal
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    throwIfAborted(signal)
    if (attempt > 0) await sleep(BACKOFF_MS[attempt - 1], signal)
    let response: any
    try {
      response = await fetch(url, { headers: options.headers ?? {}, timeout: options.timeout ?? 30, signal })
    } catch (error) {
      throwIfAborted(signal)
      lastError = error
      continue
    }
    const status: number = response.status
    if (status !== 200 && status !== 206) {
      lastError = new HttpError(status, url)
      if (retryableStatus(status)) continue
      throw lastError
    }
    try {
      return await read(response)
    } catch (error) {
      throwIfAborted(signal)
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`request failed: ${String(lastError)}`)
}

export function fetchBytes(url: string, options: FetchBytesOptions = {}): Promise<Bytes> {
  return withRetry(url, options, async response => {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (options.expectedLength !== undefined && bytes.length !== options.expectedLength) {
      throw new Error(`short read ${bytes.length}/${options.expectedLength} for ${new URL(url).hostname}`)
    }
    return bytes
  })
}

export function fetchText(url: string, options: FetchOptions = {}): Promise<string> {
  return withRetry(url, options, response => response.text())
}

export interface PlistRequest extends FetchOptions {
  method?: "GET" | "POST"
  body?: string
}

export async function fetchPlistDict(url: string, label: string, request: PlistRequest = {}): Promise<{ [key: string]: PlistValue }> {
  const response = await fetch(url, {
    method: request.method ?? "GET",
    headers: request.headers ?? {},
    body: request.body,
    timeout: request.timeout ?? 30,
    signal: request.signal,
  })
  if (response.status !== 200) throw new Error(`${label} HTTP ${response.status}`)
  const value = parseXmlPlist(await response.text())
  if (!isPlistDict(value)) throw new Error(`${label} reply is not a dictionary`)
  return value
}
