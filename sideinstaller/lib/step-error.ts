import type { TranslationKey } from "./i18n"

export class StepError extends Error {
  readonly key: TranslationKey
  readonly params?: Record<string, string | number>

  constructor(key: TranslationKey, params?: Record<string, string | number>) {
    super(key)
    this.name = "StepError"
    this.key = key
    this.params = params
  }
}

export function textOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
