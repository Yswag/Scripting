import type { Bytes } from "../util"

export function placeholderIcon(path: string): Bytes | null {
  try {
    const png = UIImage.fromFile(path)?.toPNGData()?.toUint8Array() ?? null
    return png === null || png.length === 0 ? null : png
  } catch {
    return null
  }
}
