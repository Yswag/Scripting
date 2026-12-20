import { Rectangle, gradient, type Color } from "scripting"
import { loadImage } from "./images"

type Mode = "light" | "dark"

interface Hsl {
  hue: number
  saturation: number
  lightness: number
}

function clamp(value: number, min: number = 0, max: number = 1): number {
  return Math.min(max, Math.max(min, value))
}

function luminance(color: RGBAColor): number {
  return 0.299 * color.red + 0.587 * color.green + 0.114 * color.blue
}

function rgbToHsl(red: number, green: number, blue: number): Hsl {
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const lightness = (max + min) / 2
  if (max === min) return { hue: 0, saturation: 0, lightness }
  const delta = max - min
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min)
  let hue = 0
  if (max === red) hue = (green - blue) / delta + (green < blue ? 6 : 0)
  else if (max === green) hue = (blue - red) / delta + 2
  else hue = (red - green) / delta + 4
  return { hue: hue / 6, saturation, lightness }
}

function hueToRgb(p: number, q: number, t: number): number {
  let next = t
  if (next < 0) next += 1
  if (next > 1) next -= 1
  if (next < 1 / 6) return p + (q - p) * 6 * next
  if (next < 1 / 2) return q
  if (next < 2 / 3) return p + (q - p) * (2 / 3 - next) * 6
  return p
}

function hslToRgb(hue: number, saturation: number, lightness: number): { red: number; green: number; blue: number } {
  if (saturation === 0) return { red: lightness, green: lightness, blue: lightness }
  const q = lightness < 0.5 ? lightness * (1 + saturation) : lightness + saturation - lightness * saturation
  const p = 2 * lightness - q
  return { red: hueToRgb(p, q, hue + 1 / 3), green: hueToRgb(p, q, hue), blue: hueToRgb(p, q, hue - 1 / 3) }
}

function rgba(red: number, green: number, blue: number, alpha: number): Color {
  return `rgba(${Math.round(red * 255)},${Math.round(green * 255)},${Math.round(blue * 255)},${alpha})` as Color
}

function isBrightYellow(hsl: Hsl, light: number): boolean {
  return hsl.hue >= 0.1 && hsl.hue <= 0.18 && hsl.lightness > 0.68 && hsl.saturation > 0.34 && light > 0.72
}

function isPurple(hue: number): boolean {
  return hue >= 0.68 && hue <= 0.86
}

function usable(color: RGBAColor): boolean {
  const hsl = rgbToHsl(color.red, color.green, color.blue)
  const light = luminance(color)
  const black = light < 0.1 || hsl.lightness < 0.08
  const white = light > 0.92 || (hsl.lightness > 0.88 && hsl.saturation < 0.18)
  return color.alpha > 0.5 && !black && !white
}

function usableInLight(color: RGBAColor): boolean {
  const hsl = rgbToHsl(color.red, color.green, color.blue)
  const light = luminance(color)
  const tooLight = hsl.lightness > 0.78 || light > 0.82
  const brightWhite = hsl.lightness > 0.86 && hsl.saturation < 0.22
  return !tooLight && !brightWhite && !isBrightYellow(hsl, light)
}

function pickAccent(colors: RGBAColor[], mode: Mode): RGBAColor | null {
  const candidates = colors.filter(usable)
  if (mode === "dark") return candidates[0] ?? null
  return candidates.find(usableInLight) ?? candidates[0] ?? null
}

function adjustAccent(color: RGBAColor, mode: Mode): Color {
  const hsl = rgbToHsl(color.red, color.green, color.blue)
  const neutral = hsl.saturation < 0.12
  const saturation = neutral
    ? hsl.saturation
    : mode === "light"
      ? clamp(hsl.saturation * 1.08, 0.36, 0.82)
      : clamp(hsl.saturation * 1.04, 0.32, 0.86)
  const lightness = mode === "light"
    ? clamp(hsl.lightness, 0.32, isBrightYellow(hsl, luminance(color)) ? 0.52 : 0.58)
    : clamp(hsl.lightness, 0.5, 0.76)
  const rgb = hslToRgb(hsl.hue, saturation, lightness)
  return rgba(rgb.red, rgb.green, rgb.blue, 1)
}

function pickBackground(colors: RGBAColor[]): RGBAColor | null {
  const candidates = colors.filter(usable)
  return candidates.find(color => rgbToHsl(color.red, color.green, color.blue).saturation > 0.16) ?? candidates[0] ?? null
}

function backgroundRgb(color: RGBAColor): { red: number; green: number; blue: number } {
  const hsl = rgbToHsl(color.red, color.green, color.blue)
  const saturation = isPurple(hsl.hue) ? clamp(hsl.saturation * 0.9, 0.26, 0.58) : clamp(hsl.saturation * 0.82, 0.24, 0.54)
  const lightness = hsl.lightness > 0.56 ? clamp(hsl.lightness - 0.06, 0.42, 0.66) : clamp(hsl.lightness + 0.16, 0.42, 0.66)
  return hslToRgb(hsl.hue, saturation, lightness)
}

function backgroundGradient(color: RGBAColor, mode: Mode) {
  const rgb = backgroundRgb(color)
  const purple = isPurple(rgbToHsl(color.red, color.green, color.blue).hue)
  const start = mode === "light" ? (purple ? 0.34 : 0.3) : purple ? 0.3 : 0.26
  const middle = mode === "light" ? (purple ? 0.16 : 0.13) : purple ? 0.13 : 0.105
  return gradient("linear", {
    stops: [
      { color: rgba(rgb.red, rgb.green, rgb.blue, start), location: 0 },
      { color: rgba(rgb.red, rgb.green, rgb.blue, middle), location: 0.48 },
      { color: rgba(rgb.red, rgb.green, rgb.blue, 0), location: 1 },
    ],
    startPoint: "topLeading",
    endPoint: "bottomTrailing",
  })
}

const palettes = new Map<string, RGBAColor[]>()

export function paletteFor(path: string | null): RGBAColor[] {
  if (!path) return []
  const known = palettes.get(path)
  if (known) return known
  const colors = iconColors(loadImage(path))
  palettes.set(path, colors)
  return colors
}

function iconColors(image: UIImage | null): RGBAColor[] {
  if (!image) return []
  try {
    return image
      .dominantColors(8)
      .filter(item => item.color.alpha > 0.5 && luminance(item.color) > 0.1 && luminance(item.color) < 0.97)
      .map(item => item.color)
  } catch {
    return []
  }
}

export function accentColor(colors: RGBAColor[], fallback: Color): Color {
  const light = pickAccent(colors, "light")
  const dark = pickAccent(colors, "dark")
  return {
    light: light ? adjustAccent(light, "light") : fallback,
    dark: dark ? adjustAccent(dark, "dark") : fallback,
  } as unknown as Color
}

export function solidColor(colors: RGBAColor[], fallback: Color): Color {
  const base = pickAccent(colors, "light")
  return base ? adjustAccent(base, "light") : fallback
}

export function AccentWash({ colors }: { colors: RGBAColor[] }) {
  const base = pickBackground(colors)
  if (!base) return null
  return (
    <Rectangle
      fill={{ light: backgroundGradient(base, "light"), dark: backgroundGradient(base, "dark") }}
      allowsHitTesting={false}
      accessibilityHidden
    />
  )
}
