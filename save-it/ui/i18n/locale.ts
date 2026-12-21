export type Locale = "zh-Hant" | "zh-Hans" | "en"

const TRADITIONAL_REGIONS = ["tw", "hk", "mo"]

function matchTag(raw: string): Locale | null {
  const parts = raw.toLowerCase().replace(/_/g, "-").split("-")
  if (parts[0] === "en") return "en"
  if (parts[0] !== "zh") return null
  if (parts.includes("hant")) return "zh-Hant"
  if (parts.includes("hans")) return "zh-Hans"
  return parts.some((p) => TRADITIONAL_REGIONS.includes(p)) ? "zh-Hant" : "zh-Hans"
}

export function resolveLocale(tags: readonly string[]): Locale {
  for (const tag of tags) {
    const locale = matchTag(tag)
    if (locale) return locale
  }
  return "en"
}

export function deviceLocale(): Locale {
  const tags: string[] | undefined = Device.preferredLanguages ?? Device.systemLocales
  return resolveLocale(tags ?? [])
}
