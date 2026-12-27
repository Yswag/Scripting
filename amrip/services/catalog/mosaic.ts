import type { Artwork, MediaRef } from "./refs"

export const MOSAIC_TRACKS = 12
const TILES = 4

export function mosaicOf(items: MediaRef[]): Artwork[] {
  const distinct = new Map<string, Artwork>()
  for (const { artwork } of items.slice(0, MOSAIC_TRACKS)) {
    if (artwork !== null && !distinct.has(artwork.url)) distinct.set(artwork.url, artwork)
  }
  const tiles = [...distinct.values()]
  return tiles.slice(0, tiles.length >= TILES ? TILES : 1)
}
