import type { InstallSource } from "./sources"

const SIDESTORE_ICON = "https://sidestore.io/assets/icon.png"
const LIVECONTAINER_ICON = "https://raw.githubusercontent.com/LiveContainer/LiveContainer/main/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon1024.png"

export interface BuildProfile {
  bundleIdentifier: string
  icon: string
  tint: string
}

export const BUILD_PROFILES: Record<InstallSource, BuildProfile> = {
  sideStore: { bundleIdentifier: "com.SideStore.SideStore", icon: SIDESTORE_ICON, tint: "#8E5CF7" },
  liveContainer: { bundleIdentifier: "com.kdt.livecontainer", icon: LIVECONTAINER_ICON, tint: "#3A6DF0" },
  liveContainerPlain: { bundleIdentifier: "com.kdt.livecontainer", icon: LIVECONTAINER_ICON, tint: "#2F7CF6" },
}
