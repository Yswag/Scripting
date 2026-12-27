import type { Palette } from "../catalog"
import { sha1 } from "../crypto"
import { encodeUtf8, toHex, type Bytes } from "../encoding"
import { ensureParent, removeIfPresent, toData } from "../files"

const LONG_EDGE = 600
const QUALITY = 0.85
const READABLE_CONTRAST = 4.5

export interface StoredCover {
  file: string
  palette: Palette | null
}

function luminance({ red, green, blue }: RGBAColor): number {
  const linear = (value: number): number => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
}

function contrast(left: number, right: number): number {
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05)
}

function opaqueHex(color: RGBAColor): string {
  return color.hex.slice(0, 7)
}

export function paletteFrom(colors: RGBAColor[]): Palette | null {
  const [base, ...others] = colors
  if (base === undefined) return null
  const backdrop = luminance(base)
  const readable = others.filter(color => contrast(luminance(color), backdrop) >= READABLE_CONTRAST).map(opaqueHex)
  const plain = contrast(1, backdrop) >= contrast(0, backdrop) ? "#FFFFFF" : "#000000"
  return { background: opaqueHex(base), ink: readable[0] ?? plain, secondaryInk: readable[1] ?? readable[0] ?? plain }
}

export function coverFile(key: string): string {
  return `${toHex(sha1(encodeUtf8(key)))}.jpg`
}

export function saveCover(directory: string, file: string, bytes: Bytes): StoredCover | null {
  const image = UIImage.fromData(toData(bytes))
  if (image === null) return null
  const ratio = Math.min(1, LONG_EDGE / Math.max(image.width, image.height))
  const thumbnail = image.preparingThumbnail({ width: Math.round(image.width * ratio), height: Math.round(image.height * ratio) })
  const data = thumbnail?.toJPEGData(QUALITY) ?? null
  if (thumbnail === null || data === null) return null
  const path = `${directory}/${file}`
  ensureParent(path)
  FileManager.writeAsDataSync(path, data)
  return { file, palette: paletteFrom(thumbnail.dominantColors().map(({ color }) => color)) }
}

export function pruneCovers(directory: string, used: ReadonlySet<string>): void {
  if (!FileManager.existsSync(directory)) return
  for (const file of FileManager.readDirectorySync(directory)) if (!used.has(file)) removeIfPresent(`${directory}/${file}`)
}
