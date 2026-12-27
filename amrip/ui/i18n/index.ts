import { Device, useEffect, useState } from "scripting"
import type { Language } from "../../services/settings"
import { allLanguages, ampLanguageOf, displayNameOf, hasLanguage, languageEntry, languageForLocales, languageName, localeOf, readPackFile, searchLanguages, type LanguageEntry } from "./catalog"
import { compilePack, type PluralForms, type PluralText, type RawLocalePack } from "./compile"
import { en } from "./en"
import { zhHans } from "./zh-hans"
import { zhHant, type Strings } from "./zh-hant"

export { allLanguages, ampLanguageOf, compilePack, displayNameOf, hasLanguage, languageEntry, languageForLocales, languageName, localeOf, readPackFile, searchLanguages }
export type { LanguageEntry, PluralForms, PluralText, RawLocalePack, Strings }

const BUILTIN: Record<string, Strings> = { "zh-Hant": zhHant, "zh-Hans": zhHans, en }
const cache = new Map<Language, Strings>(Object.entries(BUILTIN))
const listeners = new Set<() => void>()
let current: Language = "en"

function tableOf(language: Language): Strings {
  const cached = cache.get(language)
  if (cached !== undefined) return cached
  const raw = readPackFile(language)
  if (raw === null) return zhHant
  const compiled = compilePack(raw, localeOf(language), zhHant)
  cache.set(language, compiled)
  return compiled
}

function deviceLocales(): string[] {
  const device = Device as unknown as { preferredLanguages?: string[]; systemLocales?: string[] }
  return device.preferredLanguages ?? device.systemLocales ?? []
}

export function applyLanguage(setting: Language | null): Language {
  const next = setting !== null && hasLanguage(setting) ? setting : languageForLocales(deviceLocales())
  tableOf(next)
  if (next !== current) {
    current = next
    for (const listener of [...listeners]) listener()
  }
  return next
}

export function currentLanguage(): Language {
  return current
}

export function strings(): Strings {
  return tableOf(current)
}

export function useLanguage(): Language {
  const [language, setLanguage] = useState<Language>(current)
  useEffect(() => {
    const listener = (): void => setLanguage(current)
    listeners.add(listener)
    listener()
    return () => {
      listeners.delete(listener)
    }
  }, [])
  return language
}

export function useStrings(): Strings {
  useLanguage()
  return strings()
}
