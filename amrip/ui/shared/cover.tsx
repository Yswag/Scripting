import { Image, Rectangle, useMemo, ZStack } from "scripting"
import type { Artwork } from "../../services/catalog"

const PIXELS = [150, 300, 600, 1200]

function artworkUrl(template: string, size: number): string {
  const pixels = String(PIXELS.find(value => value >= size * 3) ?? PIXELS[PIXELS.length - 1])
  return template.replace("{w}", pixels).replace("{h}", pixels).replace("{c}", "bb").replace("{f}", "jpg")
}

function LocalCover({ path, size }: { path: string; size: number }) {
  const image = useMemo(() => UIImage.fromFile(path), [path])
  if (image === null) return <Cover artwork={null} size={size} />
  return <Image image={image} resizable aspectRatio={{ contentMode: "fill" }} frame={{ width: size, height: size }} clipped accessibilityHidden />
}

export function Cover({ artwork, size }: { artwork: Artwork | null; size: number }) {
  const blank = <Rectangle fill="tertiarySystemFill" frame={{ width: size, height: size }} />
  if (artwork === null) {
    return (
      <ZStack frame={{ width: size, height: size }}>
        {blank}
        <Image systemName="music.note" font={size * 0.36} foregroundStyle="secondaryLabel" />
      </ZStack>
    )
  }
  if (artwork.url.startsWith("/")) return <LocalCover path={artwork.url} size={size} />
  return (
    <Image
      imageUrl={artworkUrl(artwork.url, size)}
      placeholder={blank}
      resizable
      aspectRatio={{ contentMode: "fill" }}
      frame={{ width: size, height: size }}
      clipped
      accessibilityHidden
    />
  )
}
