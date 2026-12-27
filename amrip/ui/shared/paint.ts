import { Device, type Color, type ColorScheme } from "scripting"
import type { Artwork } from "../../services/catalog"

export interface Paint {
  background: Color
  ink: Color
}

export const EDGE = 20
export const SCREEN_WIDTH: number = Device.screen.width

const NEUTRAL: Paint = { background: "systemBackground", ink: "label" }

export function inverted(paint: Paint): Paint {
  return { background: paint.ink, ink: paint.background }
}

export function paintOf(artwork: Artwork | null): Paint {
  const palette = artwork?.palette ?? null
  return palette === null ? NEUTRAL : { background: palette.background as Color, ink: palette.ink as Color }
}

export function schemeOf(artwork: Artwork | null): ColorScheme | null {
  const ink = artwork?.palette?.ink
  if (ink === undefined) return null
  const [red, green, blue] = [1, 3, 5].map(at => parseInt(ink.slice(at, at + 2), 16))
  return red * 0.299 + green * 0.587 + blue * 0.114 < 128 ? "light" : "dark"
}

const WIDE = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/
const WIDE_EM = 1.02
const NARROW_EM = 0.38
const SINGLE_LINE_MIN: Record<2 | 3, number> = { 2: 44, 3: 60 }

export function fitTitle(title: string, options: { width: number; max: number; min: number; lines?: 2 | 3 }): { font: number; lineLimit: number } {
  const units = Math.max(0.5, [...title].reduce((sum, character) => sum + (WIDE.test(character) ? WIDE_EM : NARROW_EM), 0))
  const lines = options.lines ?? 2
  const threshold = SINGLE_LINE_MIN[lines]
  const single = options.width / units
  if (single >= threshold) return { font: Math.round(Math.min(options.max, single)), lineLimit: 1 }
  return { font: Math.round(Math.max(options.min, Math.min(threshold, options.width * (lines - 0.3) / units))), lineLimit: lines }
}
