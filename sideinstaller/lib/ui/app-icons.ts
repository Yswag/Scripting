import type { InstallSource } from "../builds"
import { iconFile } from "../icons"
import type { TranslationKey } from "../i18n"
import { sourceLibrary } from "./source-manager"

const SIDESTORE_ICON = "https://sidestore.io/assets/icon.png"
const LIVECONTAINER_ICON = "https://raw.githubusercontent.com/LiveContainer/LiveContainer/main/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon1024.png"

export interface BuildLook {
  icon: string
  tint: string
  note: TranslationKey
}

export const BUILD_LOOK: Record<InstallSource, BuildLook> = {
  sideStore: { icon: SIDESTORE_ICON, tint: "#8E5CF7", note: "home.plate.sideStore" },
  liveContainer: { icon: LIVECONTAINER_ICON, tint: "#3A6DF0", note: "home.plate.liveContainer" },
  liveContainerPlain: { icon: LIVECONTAINER_ICON, tint: "#2F7CF6", note: "home.plate.liveContainerPlain" },
}

const KNOWN: Record<string, { icon: string, tint: string }> = {
  "com.SideStore.SideStore": BUILD_LOOK.sideStore,
  "com.kdt.livecontainer": BUILD_LOOK.liveContainer,
}

export interface IconLook {
  file?: string
  url?: string
  tint?: string
}

export function lookOf(identifier: string, teamId: string): IconLook {
  const suffix = teamId.length > 0 ? `.${teamId}` : ""
  const base = suffix.length > 0 && identifier.endsWith(suffix) ? identifier.slice(0, -suffix.length) : identifier
  const file = iconFile(base) ?? undefined
  const known = KNOWN[base]
  if (known !== undefined) return { file, url: known.icon, tint: known.tint }
  for (const entry of sourceLibrary().list) {
    const app = entry.source?.apps.find(candidate => candidate.bundleIdentifier === base)
    if (app !== undefined) return { file, url: app.iconURL, tint: app.tint }
  }
  return { file }
}
