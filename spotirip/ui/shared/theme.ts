import { Device, gradient, type Color, type LinearGradient } from "scripting"

export const SPOTIFY_BG: Color = "#121212"
export const SPOTIFY_SURFACE: Color = "#181818"
export const SPOTIFY_SURFACE_ALT: Color = "#242424"
export const SPOTIFY_SURFACE_HIGH: Color = "#2A2A2A"
export const SPOTIFY_BORDER: Color = "rgba(255,255,255,0.08)"
export const SPOTIFY_GREEN: Color = "#1ED760"
export const SPOTIFY_GREEN_DIM: Color = "rgba(30,215,96,0.18)"
export const SPOTIFY_TEXT: Color = "#FFFFFF"
export const SPOTIFY_TEXT_MUTED: Color = "#B3B3B3"
export const SPOTIFY_TEXT_SUBTLE: Color = "#7A7A7A"
export const SPOTIFY_DANGER: Color = "#E91429"
export const SPOTIFY_DANGER_DIM: Color = "rgba(233,20,41,0.18)"
export const SPOTIFY_LIKED_TOP: Color = "#450AF5"
export const SPOTIFY_LIKED_MID: Color = "#8E8EE5"
export const SPOTIFY_LIKED_END: Color = "#C4EFD9"

export const HAS_LIQUID_GLASS: boolean = Number.parseInt(Device.systemVersion, 10) >= 26

export const COVER_SIZE: { row: number; card: number; artistCard: number } = { row: 52, card: 144, artistCard: 120 }

export interface CardBackground {
  style: Color
  shape: { type: "rect"; cornerRadius: number; style: "continuous" }
}

export function cardBackground(style: Color = SPOTIFY_SURFACE, cornerRadius: number = 12): CardBackground {
  return { style, shape: { type: "rect", cornerRadius, style: "continuous" } }
}

export function hexToRgba(hex: string, alpha: number): Color {
  const cleaned: string = hex.replace(/^#/, "")
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `rgba(42,42,42,${alpha})` as Color
  }
  const r: number = Number.parseInt(cleaned.slice(0, 2), 16)
  const g: number = Number.parseInt(cleaned.slice(2, 4), 16)
  const b: number = Number.parseInt(cleaned.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${alpha})` as Color
}

export function heroGradient(accentHex: string, start: number): LinearGradient {
  const base: string = accentHex !== "" ? accentHex : "#343434"
  return gradient("linear", {
    stops: [
      { color: hexToRgba(base, 0.72), location: start },
      { color: hexToRgba(base, 0.34), location: start + (1 - start) * 0.45 },
      { color: SPOTIFY_BG, location: 1 },
    ],
    startPoint: "top",
    endPoint: "bottom",
  })
}

export function likedGradient(): LinearGradient {
  return gradient("linear", {
    stops: [
      { color: SPOTIFY_LIKED_TOP, location: 0 },
      { color: SPOTIFY_LIKED_MID, location: 0.68 },
      { color: SPOTIFY_LIKED_END, location: 1 },
    ],
    startPoint: "topLeading",
    endPoint: "bottomTrailing",
  })
}

export function screenWidth(): number {
  const width: number = Device.screen.width
  return Number.isFinite(width) && width > 0 ? width : 390
}

export function gridColumnWidth(columns: number, horizontalPadding: number, spacing: number): number {
  const available: number = screenWidth() - horizontalPadding * 2 - spacing * (columns - 1)
  return Math.max(100, Math.floor(available / columns))
}
