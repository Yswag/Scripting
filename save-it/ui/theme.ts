import { useColorScheme } from "scripting"
import type { Color } from "scripting"
import { activeLocale } from "./i18n"

export interface Palette {
  paper: Color
  ink: Color
  muted: Color
  hairline: Color
  soft: Color
  vermilion: Color
}

const LIGHT: Palette = {
  paper: "#F2EEE6",
  ink: "#14120F",
  muted: "#6E6659",
  hairline: "rgba(20,18,15,0.12)",
  soft: "rgba(20,18,15,0.06)",
  vermilion: "#C43B2A",
}

const DARK: Palette = {
  paper: "#171512",
  ink: "#EDE7DC",
  muted: "#9A9083",
  hairline: "rgba(237,231,220,0.14)",
  soft: "rgba(237,231,220,0.08)",
  vermilion: "#E0553F",
}

export function paletteFor(scheme: "light" | "dark"): Palette {
  return scheme === "dark" ? DARK : LIGHT
}

export function usePalette(): Palette {
  return paletteFor(useColorScheme() === "dark" ? "dark" : "light")
}

function script(): "SC" | "TC" {
  return activeLocale() === "zh-Hans" ? "SC" : "TC"
}

export const fonts = {
  title: (size: number) => ({ name: `STSongti-${script()}-Bold`, size }),
  ping: (size: number, weight: "Regular" | "Medium" | "Semibold" = "Regular") => ({ name: `PingFang${script()}-${weight}`, size }),
  mono: (size: number) => ({ name: "Menlo-Regular", size }),
}

export const layout = {
  margin: 24,
  ctaHeight: 56,
  fieldHeight: 44,
}
