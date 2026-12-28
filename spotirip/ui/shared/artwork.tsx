import { Image, Rectangle, Text, ZStack, type Color } from "scripting"
import {
  SPOTIFY_BG,
  SPOTIFY_GREEN,
  SPOTIFY_SURFACE_HIGH,
  SPOTIFY_TEXT,
  SPOTIFY_TEXT_MUTED,
  heroGradient,
  likedGradient,
  screenWidth,
} from "./theme"

export interface CoverProps {
  url: string
  size: number
  radius?: number
  circle?: boolean
  icon?: string
}

const MAX_LOCAL_IMAGE_CACHE: number = 120
const localImageCache: Map<string, UIImage | null> = new Map<string, UIImage | null>()

function isLocalPath(url: string): boolean {
  return url.startsWith("/") || url.startsWith("file://")
}

function loadLocalImage(rawPath: string): UIImage | null {
  const filePath: string = rawPath.startsWith("file://") ? rawPath.slice("file://".length) : rawPath
  if (localImageCache.has(filePath)) return localImageCache.get(filePath) ?? null
  let loaded: UIImage | null = null
  try {
    loaded = UIImage.fromFile(filePath)
  } catch {
    loaded = null
  }
  if (localImageCache.size >= MAX_LOCAL_IMAGE_CACHE) {
    const oldest: string | undefined = localImageCache.keys().next().value
    if (oldest !== undefined) localImageCache.delete(oldest)
  }
  localImageCache.set(filePath, loaded)
  return loaded
}

export function clearLocalImageCache(filePath?: string): void {
  if (filePath === undefined) {
    localImageCache.clear()
    return
  }
  localImageCache.delete(filePath)
}

export function Cover({ url, size, radius = 6, circle = false, icon = "music.note" }: CoverProps) {
  const cornerRadius: number = circle ? size / 2 : radius
  const shape = { type: "rect" as const, cornerRadius, style: "continuous" as const }
  const fallback = (
    <ZStack frame={{ width: size, height: size }} clipShape={shape}>
      <Rectangle fill={SPOTIFY_SURFACE_HIGH} frame={{ width: size, height: size }} />
      <Image systemName={icon} font={Math.max(14, Math.round(size * 0.36))} foregroundStyle={SPOTIFY_TEXT_MUTED} />
    </ZStack>
  )
  if (url === "") return fallback
  if (isLocalPath(url)) {
    const localImage: UIImage | null = loadLocalImage(url)
    if (localImage === null) return fallback
    return (
      <Image
        image={localImage}
        resizable
        aspectRatio={{ contentMode: "fill" }}
        frame={{ width: size, height: size }}
        clipShape={shape}
        accessibilityHidden
      />
    )
  }
  return (
    <Image
      imageUrl={url}
      placeholder={fallback}
      resizable
      aspectRatio={{ contentMode: "fill" }}
      frame={{ width: size, height: size }}
      clipShape={shape}
      accessibilityHidden
    />
  )
}

export function LikedSongsCover({ size, radius = 6 }: { size: number; radius?: number }) {
  const shape = { type: "rect" as const, cornerRadius: radius, style: "continuous" as const }
  return (
    <ZStack frame={{ width: size, height: size }} clipShape={shape}>
      <Rectangle fill={likedGradient()} frame={{ width: size, height: size }} />
      <Image
        systemName="heart.fill"
        font={Math.max(16, Math.round(size * 0.42))}
        foregroundStyle={SPOTIFY_TEXT}
      />
    </ZStack>
  )
}

export function AvatarBadge({ name, url, colorHex = "", size }: { name: string; url: string; colorHex?: string; size: number }) {
  const shape = { type: "rect" as const, cornerRadius: size / 2, style: "continuous" as const }
  const fillColor: Color = /^#[0-9a-fA-F]{6}$/.test(colorHex) ? (colorHex as Color) : SPOTIFY_GREEN
  const initial: string = name.trim() !== "" ? name.trim().slice(0, 1).toUpperCase() : "S"
  const fallback = (
    <ZStack frame={{ width: size, height: size }} clipShape={shape}>
      <Rectangle fill={fillColor} frame={{ width: size, height: size }} />
      <Text font={Math.max(14, Math.round(size * 0.46))} fontWeight="bold" foregroundStyle="#000000">
        {initial}
      </Text>
    </ZStack>
  )
  if (url === "") return fallback
  return (
    <Image
      imageUrl={url}
      placeholder={fallback}
      resizable
      aspectRatio={{ contentMode: "fill" }}
      frame={{ width: size, height: size }}
      clipShape={shape}
      accessibilityHidden
    />
  )
}

export function HeroBackdrop({
  imageUrl,
  accentHex,
  height: visibleHeight,
  bleed,
}: {
  imageUrl: string
  accentHex: string
  height: number
  bleed: number
}) {
  const width: number = screenWidth()
  const height: number = visibleHeight + bleed
  return (
    <ZStack frame={{ width, height }} clipped accessibilityHidden>
      <Rectangle fill={SPOTIFY_BG} frame={{ width, height }} />
      {imageUrl !== "" ? (
        <Image
          imageUrl={imageUrl}
          resizable
          aspectRatio={{ contentMode: "fill" }}
          frame={{ width, height }}
          blur={44}
          opacity={0.42}
          clipped
          accessibilityHidden
        />
      ) : null}
      <Rectangle fill={heroGradient(accentHex, bleed / height)} frame={{ width, height }} />
    </ZStack>
  )
}
