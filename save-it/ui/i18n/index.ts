import type { Messages } from "./messages"
import type { Locale } from "./locale"
import { deviceLocale } from "./locale"
import type { UiError } from "../errors"
import { zhHant } from "./zh-Hant"
import { zhHans } from "./zh-Hans"
import { en } from "./en"

export type { Messages } from "./messages"
export type { Locale } from "./locale"

export const CATALOGS: Record<Locale, Messages> = {
  "zh-Hant": zhHant,
  "zh-Hans": zhHans,
  en,
}

let active: Locale = deviceLocale()

export function activeLocale(): Locale {
  return active
}

export function setLocale(locale: Locale): void {
  active = locale
}

export function t(): Messages {
  return CATALOGS[active]
}

export function errorText(error: UiError): string {
  const m = t()
  const base = m.errors[error.key]
  return error.detail ? `${base}${m.detailSeparator}${error.detail}` : base
}
