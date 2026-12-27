import { Path, Script } from "scripting"
import type { Language } from "../../services/settings"
import type { RawLocalePack } from "./compile"

export interface LanguageEntry {
  id: Language
  name: string
  english: string
  locale: string
  amp: string
  aliases?: string[]
  match?: string[]
  autoDetect?: boolean
  displayCode?: string
}

const I18N_DIR: string = Path.join(Script.directory, "assets", "i18n")
const MANIFEST_PATH: string = Path.join(I18N_DIR, "manifest.json")

const CORE_ENTRIES: LanguageEntry[] = [
  { id: "zh-Hant", name: "繁體中文", english: "Traditional Chinese", locale: "zh-Hant-TW", amp: "zh-Hant", aliases: ["中文", "繁中", "正體中文", "台灣"] },
  { id: "zh-Hans", name: "简体中文", english: "Simplified Chinese", locale: "zh-Hans-CN", amp: "zh-Hans", aliases: ["中文", "简中", "簡中", "普通话"] },
  { id: "en", name: "English", english: "English", locale: "en-US", amp: "en", aliases: ["英文", "英語", "英语"] },
]

let loadedEntries: LanguageEntry[] | null = null
let entryMap: Map<string, LanguageEntry> | null = null

function parseEntry(raw: unknown): LanguageEntry | null {
  if (typeof raw !== "object" || raw === null) return null
  const item = raw as Record<string, unknown>
  if (typeof item.id !== "string" || typeof item.name !== "string" || typeof item.english !== "string") return null
  if (typeof item.locale !== "string" || typeof item.amp !== "string") return null
  const entry: LanguageEntry = {
    id: item.id,
    name: item.name,
    english: item.english,
    locale: item.locale,
    amp: item.amp,
  }
  if (Array.isArray(item.aliases) && item.aliases.every(alias => typeof alias === "string")) entry.aliases = item.aliases
  if (Array.isArray(item.match) && item.match.every(tag => typeof tag === "string")) entry.match = item.match
  if (typeof item.autoDetect === "boolean") entry.autoDetect = item.autoDetect
  if (typeof item.displayCode === "string") entry.displayCode = item.displayCode
  return entry
}

function loadManifest(): LanguageEntry[] {
  if (loadedEntries !== null) return loadedEntries
  const list: LanguageEntry[] = []
  const seen = new Set<string>()
  try {
    if (FileManager.existsSync(MANIFEST_PATH)) {
      const parsed: unknown = JSON.parse(FileManager.readAsStringSync(MANIFEST_PATH))
      if (Array.isArray(parsed)) {
        for (const raw of parsed) {
          const entry = parseEntry(raw)
          if (entry !== null && !seen.has(entry.id)) {
            seen.add(entry.id)
            list.push(entry)
          }
        }
      }
    }
  } catch {}
  for (const core of CORE_ENTRIES) {
    if (!seen.has(core.id)) {
      seen.add(core.id)
      list.unshift(core)
    }
  }
  loadedEntries = list
  entryMap = new Map(list.map(entry => [entry.id, entry]))
  return list
}

export function allLanguages(): readonly LanguageEntry[] {
  return loadManifest()
}

export function languageEntry(id: string): LanguageEntry | null {
  loadManifest()
  return entryMap?.get(id) ?? null
}

export function hasLanguage(id: string): boolean {
  return languageEntry(id) !== null
}

export function languageName(id: string): string {
  return languageEntry(id)?.name ?? id
}

export function localeOf(id: string): string {
  return languageEntry(id)?.locale ?? "zh-Hant-TW"
}

export function ampLanguageOf(id: string): string {
  return languageEntry(id)?.amp ?? "zh-Hant"
}

export function readPackFile(id: string): RawLocalePack | null {
  const path = Path.join(I18N_DIR, `${id}.json`)
  try {
    if (!FileManager.existsSync(path)) return null
    const parsed: unknown = JSON.parse(FileManager.readAsStringSync(path))
    return typeof parsed === "object" && parsed !== null ? parsed as RawLocalePack : null
  } catch {
    return null
  }
}

export function displayNameOf(entry: LanguageEntry, displayNames: Intl.DisplayNames | null): string | null {
  let label: string = entry.english
  if (displayNames !== null && (entry.autoDetect !== false || entry.displayCode !== undefined)) {
    const code = entry.displayCode ?? entry.id
    try {
      const localized = displayNames.of(code)
      if (localized !== undefined && localized.toLowerCase() !== code.toLowerCase()) label = localized
    } catch {}
  }
  return label.toLowerCase() === entry.name.toLowerCase() ? null : label
}

function isAutoDetectable(entry: LanguageEntry): boolean {
  return entry.autoDetect !== false
}

function detectChinese(parts: string[]): Language {
  if (parts.includes("hans")) return "zh-Hans"
  if (parts.includes("hant")) return "zh-Hant"
  return ["tw", "hk", "mo"].some(region => parts.includes(region)) ? "zh-Hant" : "zh-Hans"
}

function matchLocale(locale: string, candidates: LanguageEntry[]): Language | null {
  const parts = locale.toLowerCase().split(/[-_]/).filter(part => part.length > 0)
  if (parts.length === 0) return null
  const normalized = parts.join("-")
  if (parts[0] === "zh") {
    const chinese = detectChinese(parts)
    if (candidates.some(entry => entry.id === chinese)) return chinese
  }
  for (const entry of candidates) {
    if (entry.id.toLowerCase() === normalized) return entry.id
    if (entry.match?.some(tag => tag.toLowerCase() === normalized)) return entry.id
  }
  if (parts.length >= 2) {
    const langRegion = `${parts[0]}-${parts[1]}`
    for (const entry of candidates) {
      if (entry.id.toLowerCase() === langRegion) return entry.id
      if (entry.match?.some(tag => tag.toLowerCase() === langRegion)) return entry.id
    }
  }
  const primary = parts[0]
  for (const entry of candidates) {
    if (entry.id.toLowerCase() === primary) return entry.id
    if (entry.match?.some(tag => tag.toLowerCase() === primary)) return entry.id
  }
  return null
}

export function languageForLocales(locales: string[]): Language {
  const candidates = loadManifest().filter(isAutoDetectable)
  for (const locale of locales) {
    const matched = matchLocale(locale, candidates)
    if (matched !== null) return matched
  }
  return "en"
}

export function searchLanguages(query: string, displayLocale: string): LanguageEntry[] {
  const entries = loadManifest()
  const wanted = query.trim().toLowerCase()
  if (wanted === "") return [...entries]
  let displayNames: Intl.DisplayNames | null = null
  try {
    displayNames = new Intl.DisplayNames([displayLocale], { type: "language" })
  } catch {}
  return entries.filter(entry => {
    if (entry.id.toLowerCase().includes(wanted)) return true
    if (entry.name.toLowerCase().includes(wanted)) return true
    if (entry.english.toLowerCase().includes(wanted)) return true
    if (entry.aliases?.some(alias => alias.toLowerCase().includes(wanted))) return true
    const localized = displayNameOf(entry, displayNames)
    return localized !== null && localized.toLowerCase().includes(wanted)
  })
}
