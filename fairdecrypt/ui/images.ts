const images = new Map<string, UIImage | null>()

export function loadImage(path: string): UIImage | null {
  if (!images.has(path)) images.set(path, UIImage.fromFile(path))
  return images.get(path) ?? null
}
