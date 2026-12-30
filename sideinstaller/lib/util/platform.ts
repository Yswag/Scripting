export type AppPlatform = "iOS" | "tvOS"

export function platformFromInfoName(name: string): AppPlatform | null {
  switch (name.toLowerCase()) {
    case "appletvos": return "tvOS"
    case "iphoneos": return "iOS"
    default: return null
  }
}

export function devicePlatformOf(identifier: string | null | undefined): AppPlatform | null {
  if (typeof identifier !== "string" || identifier.length === 0) return null
  if (identifier.includes("AppleTV")) return "tvOS"
  if (identifier.includes("iPhone") || identifier.includes("iPad")) return "iOS"
  return null
}
