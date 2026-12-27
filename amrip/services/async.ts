import type { AbortSignal } from "scripting"

export function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason
  if (reason instanceof Error && reason.name === "AbortError") return reason
  const error = new Error("aborted")
  error.name = "AbortError"
  return error
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError"
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError(signal)
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal))
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortError(signal as AbortSignal))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve(undefined)
    }, ms)
    signal?.addEventListener("abort", onAbort)
  })
}

export function yieldToMain(): Promise<void> {
  return sleep(0)
}

export interface Once<T> {
  get(): Promise<T>
  reset(): void
  invalidate(value: T): boolean
}

export function once<T>(load: () => Promise<T>): Once<T> {
  let pending: Promise<T> | null = null
  let settled: { value: T } | null = null
  const reset = (): void => {
    pending = null
    settled = null
  }
  return {
    get(): Promise<T> {
      if (pending !== null) return pending
      const tracked: Promise<T> = load().then(
        value => {
          if (pending === tracked) settled = { value }
          return value
        },
        (error: unknown) => {
          if (pending === tracked) pending = null
          throw error
        },
      )
      pending = tracked
      return tracked
    },
    reset,
    invalidate(value: T): boolean {
      if (settled === null || settled.value !== value) return false
      reset()
      return true
    },
  }
}
