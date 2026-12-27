import type { AbortSignal } from "scripting"
import type { AmpPage, AmpQuery, AmpReader } from "./amp"

interface LanguageSupport {
  fallback: string
  supported: string[]
}

const KEY = "amrip.languages"
const ALTERNATIVES: Record<string, string[]> = {
  "zh-Hant": ["zh-Hant", "zh-Hans"],
  "zh-Hans": ["zh-Hans", "zh-Hant"],
}

function parseSupport(value: any): LanguageSupport | null {
  const supported: unknown = value?.supported
  if (typeof value?.fallback !== "string" || !Array.isArray(supported) || !supported.every(tag => typeof tag === "string")) return null
  return { fallback: value.fallback, supported }
}

function storedSupport(region: string): LanguageSupport | null {
  try {
    return parseSupport(JSON.parse(Storage.get<string>(`${KEY}.${region}`) ?? "null"))
  } catch {
    return null
  }
}

function candidatesFor(language: string): string[] {
  if (language === "") return []
  const preset = ALTERNATIVES[language]
  if (preset !== undefined) return preset
  const dash = language.indexOf("-")
  return dash === -1 ? [language] : [language, language.slice(0, dash)]
}

export function pickLanguageTag(language: string, support: LanguageSupport): string | null {
  for (const wanted of candidatesFor(language)) {
    const lower = wanted.toLowerCase()
    const tag = support.supported.find(candidate => {
      const normalized = candidate.toLowerCase()
      return normalized === lower || normalized.startsWith(`${lower}-`)
    })
    if (tag !== undefined) return tag === support.fallback ? null : tag
  }
  return null
}

export class LocalizedAmp implements AmpReader {
  private readonly amp: AmpReader
  private current: string
  private readonly known = new Map<string, Promise<LanguageSupport | null>>()

  constructor(amp: AmpReader, language: string) {
    this.amp = amp
    this.current = language
  }

  get language(): string {
    return this.current
  }

  setLanguage(language: string): void {
    this.current = language
  }

  storefront(): Promise<string> {
    return this.amp.storefront()
  }

  async get(path: string, query: AmpQuery = {}, signal?: AbortSignal): Promise<any | null> {
    return this.amp.get(path, await this.localize(path, query), signal)
  }

  async page(pathOrNext: string, query: AmpQuery = {}, signal?: AbortSignal): Promise<AmpPage> {
    return this.amp.page(pathOrNext, await this.localize(pathOrNext, query), signal)
  }

  private async localize(path: string, query: AmpQuery): Promise<AmpQuery> {
    if (query.l !== undefined) return query
    const language = this.current
    const region = await this.regionOf(path)
    const support = region === null ? null : await this.supportOf(region)
    const tag = support === null ? null : pickLanguageTag(language, support)
    return tag === null ? query : { ...query, l: tag }
  }

  private async regionOf(path: string): Promise<string | null> {
    if (path.startsWith("/v1/me/recommendations")) return this.amp.storefront()
    return /^\/v1\/(?:catalog|editorial)\/([a-z]{2})\//.exec(path)?.[1] ?? null
  }

  private supportOf(region: string): Promise<LanguageSupport | null> {
    const known = this.known.get(region)
    if (known !== undefined) return known
    const stored = storedSupport(region)
    const loading = stored !== null ? Promise.resolve(stored) : this.fetchSupport(region)
    this.known.set(region, loading)
    return loading
  }

  private async fetchSupport(region: string): Promise<LanguageSupport | null> {
    try {
      const attributes = (await this.amp.get(`/v1/storefronts/${region}`))?.data?.[0]?.attributes
      const support = parseSupport({ fallback: attributes?.defaultLanguageTag, supported: attributes?.supportedLanguageTags })
      if (support !== null) Storage.set(`${KEY}.${region}`, JSON.stringify(support))
      else this.known.delete(region)
      return support
    } catch {
      this.known.delete(region)
      return null
    }
  }
}
