import { Button, Capsule, HStack, Image, ProgressView, Rectangle, RoundedRectangle, Text, VStack, ZStack, gradient, useColorScheme, useEffect, useObservable } from "scripting"
import type { Color, LinearGradient } from "scripting"

export const MARGIN = 24

export const EDGE = 16

export interface Palette {
  fill: Color
  onFill: Color
  text: Color
}

const NEUTRAL: Palette = { fill: "label", onFill: "systemBackground", text: "label" }

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

export function paletteOf(tint: string | undefined, scheme: "light" | "dark"): Palette {
  if (tint === undefined || !/^#[0-9A-F]{6}$/i.test(tint)) return NEUTRAL
  const light = luminance(tint)
  if (scheme === "dark" ? light < 0.03 : light > 0.75) return NEUTRAL
  return { fill: tint as Color, onFill: light > 0.5 ? "black" : "white", text: tint as Color }
}

function parseHexRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]
}

export function tintRgba(tint: string | undefined, alpha: number, scheme: "light" | "dark"): Color | null {
  if (tint === undefined || paletteOf(tint, scheme).fill === "label") return null
  const [r, g, b] = parseHexRgb(tint)
  return `rgba(${r},${g},${b},${alpha})` as Color
}

export function tintWash(
  tint: string | undefined,
  scheme: "light" | "dark",
  options?: { peak?: number, mid?: number, diagonal?: boolean },
): LinearGradient | null {
  if (tint === undefined || paletteOf(tint, scheme).fill === "label") return null
  const [r, g, b] = parseHexRgb(tint)
  const peak: number = options?.peak ?? (scheme === "dark" ? 0.24 : 0.16)
  const mid: number = options?.mid ?? Number((peak * 0.32).toFixed(3))
  const diagonal: boolean = options?.diagonal === true
  return gradient("linear", {
    colors: [
      `rgba(${r},${g},${b},${peak})` as Color,
      `rgba(${r},${g},${b},${mid})` as Color,
      `rgba(${r},${g},${b},0)` as Color,
    ],
    startPoint: diagonal ? "topLeading" : "top",
    endPoint: diagonal ? "bottomTrailing" : "bottom",
  })
}

export function usePalette(tint: string | undefined): Palette {
  const scheme = useColorScheme()
  return paletteOf(tint, scheme === "dark" ? "dark" : "light")
}

export function squircle(size: number) {
  return { type: "rect" as const, cornerRadius: size * 0.225, style: "continuous" as const }
}

export function Caption({ children, color = "tertiaryLabel", verbatim = false }: { children: string, color?: Color, verbatim?: boolean }) {
  return (
    <Text font="caption2" fontDesign="monospaced" fontWeight="medium" kerning={verbatim ? 0.4 : 1.2} textCase={verbatim ? null : "uppercase"} foregroundStyle={color} lineLimit={1} truncationMode="middle">
      {children}
    </Text>
  )
}

export function Hairline() {
  return <Rectangle fill="separator" frame={{ height: 0.5 }} />
}

export function NumberedSteps({ text }: { text: string }) {
  return (
    <VStack alignment="leading" spacing={14}>
      {text.split("\n").map((line, index) => (
        <HStack key={`${index}`} alignment="firstTextBaseline" spacing={14}>
          <Text font={15} fontDesign="monospaced" fontWeight="medium" foregroundStyle="tertiaryLabel">{`0${index + 1}`}</Text>
          <Text font="body" multilineTextAlignment="leading">{line}</Text>
        </HStack>
      ))}
    </VStack>
  )
}

function IconBadge({ label, size }: { label: string, size: number }) {
  const font = Math.max(8, Math.round(size * 0.1))
  return (
    <Text
      font={font}
      fontDesign="monospaced"
      fontWeight="heavy"
      kerning={font * 0.08}
      textCase="uppercase"
      foregroundStyle="systemBackground"
      lineLimit={1}
      fixedSize
      padding={{ horizontal: Math.max(5, Math.round(font * 0.6)), vertical: Math.max(2, Math.round(font * 0.22)) }}
      background={<Capsule fill="label" />}
      overlay={<Capsule stroke={{ shapeStyle: "systemBackground", strokeStyle: { lineWidth: Math.max(2, size * 0.022) } }} />}
      offset={{ x: 0, y: Math.round(font * 0.85) }}
    >
      {label}
    </Text>
  )
}

const images = new Map<string, UIImage | null>()

function loadImage(path: string): UIImage | null {
  if (!images.has(path)) images.set(path, UIImage.fromFile(path))
  return images.get(path) ?? null
}

export function AppIcon({ url, file, name, size, saturation = 1, ribbon }: {
  url?: string
  file?: string | null
  name: string
  size: number
  saturation?: number
  ribbon?: string
}) {
  const icon = <IconArtwork url={url} file={file ?? undefined} name={name} size={size} saturation={saturation} />
  if (ribbon === undefined) return icon
  return (
    <ZStack frame={{ width: size, height: size }} overlay={{ alignment: "bottom", content: <IconBadge label={ribbon} size={size} /> }}>
      {icon}
    </ZStack>
  )
}

const MONOGRAM_TONES: readonly [Color, Color][] = [
  ["rgb(10,132,255)", "rgb(0,98,214)"],
  ["rgb(94,92,230)", "rgb(66,64,196)"],
  ["rgb(48,176,199)", "rgb(26,140,168)"],
  ["rgb(48,209,88)", "rgb(30,168,66)"],
  ["rgb(255,149,0)", "rgb(220,114,0)"],
  ["rgb(255,69,58)", "rgb(214,44,36)"],
  ["rgb(50,173,230)", "rgb(24,136,198)"],
  ["rgb(175,82,222)", "rgb(138,56,188)"],
]

function monogramTone(name: string): [Color, Color] {
  let hash = 2166136261
  for (let index = 0; index < name.length; index++) {
    hash ^= name.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return MONOGRAM_TONES[(hash >>> 0) % MONOGRAM_TONES.length]
}

function IconArtwork({ url, file, name, size, saturation }: { url?: string, file?: string, name: string, size: number, saturation: number }) {
  const image = file !== undefined ? loadImage(file) : null
  const [topColor, bottomColor] = monogramTone(name)
  const monogram = (
    <ZStack frame={{ width: size, height: size }}>
      <Rectangle
        fill={gradient("linear", {
          colors: [topColor, bottomColor],
          startPoint: "topLeading",
          endPoint: "bottomTrailing",
        })}
      />
      <Text font={size * 0.44} fontWeight="bold" fontDesign="rounded" foregroundStyle="white">
        {name.slice(0, 1).toUpperCase()}
      </Text>
    </ZStack>
  )
  return (
    <ZStack
      frame={{ width: size, height: size }}
      clipShape={squircle(size)}
      saturation={saturation}
      overlay={<RoundedRectangle cornerRadius={size * 0.225} style="continuous" stroke={{ shapeStyle: "separator", strokeStyle: { lineWidth: 0.5 } }} opacity={0.65} />}
    >
      {image !== null
        ? <Image image={image} resizable scaleToFill frame={{ width: size, height: size }} />
        : url !== undefined
          ? <Image imageUrl={url} placeholder={monogram} resizable scaleToFill frame={{ width: size, height: size }} />
          : monogram}
    </ZStack>
  )
}

export function WideButton({ title, palette, action, disabled = false, busy = false, width }: {
  title: string
  palette: Palette
  action: () => void
  disabled?: boolean
  busy?: boolean
  width?: number
}) {
  return (
    <Button action={action} buttonStyle="plain" disabled={disabled || busy}>
      <HStack
        spacing={10}
        frame={width !== undefined ? { width, height: 50 } : { maxWidth: "infinity", minHeight: 50 }}
        background={<Rectangle fill={palette.fill} opacity={busy ? 0.14 : 1} clipShape="capsule" />}
        opacity={disabled && !busy ? 0.35 : 1}
        animation={{ animation: SETTLE, value: busy }}
      >
        {busy ? <ProgressView controlSize="small" tint={palette.text} /> : null}
        <Text font="body" fontWeight="semibold" foregroundStyle={busy ? palette.text : palette.onFill} contentTransition="opacity">
          {title}
        </Text>
      </HStack>
    </Button>
  )
}

export function EmptyState({ systemImage, title, action }: { systemImage: string, title: string, action?: { title: string, run: () => void } }) {
  return (
    <VStack spacing={12} frame={{ maxWidth: "infinity" }} padding={{ vertical: 80 }}>
      <Image systemName={systemImage} font={40} fontWeight="light" foregroundStyle="tertiaryLabel" />
      <Text font="title3" fontWeight="semibold" foregroundStyle="secondaryLabel">{title}</Text>
      {action !== undefined
        ? (
          <Button action={action.run} buttonStyle="plain">
            <Text font="body" fontWeight="semibold" foregroundStyle="label" padding={{ horizontal: 18, vertical: 9 }} background={<Rectangle fill="tertiarySystemFill" clipShape="capsule" />}>
              {action.title}
            </Text>
          </Button>
        )
        : null}
    </VStack>
  )
}

export const SETTLE = Animation.smooth({ duration: 0.4 })

export const RISE = Transition.opacity().combined(Transition.move("bottom"))

export const FADE = Transition.opacity()

const SKELETON_WIDTHS: [number, number][] = [[210, 150], [170, 120], [240, 90]]

export function SkeletonRows({ count = 3 }: { count?: number }) {
  const dim = useObservable(false)
  useEffect(() => {
    withAnimation(Animation.smooth({ duration: 0.9 }).repeatForever(true), () => dim.setValue(true))
  }, [])
  return (
    <VStack spacing={0} opacity={dim.value === true ? 0.45 : 1}>
      <Hairline />
      {Array.from({ length: count }, (_, index) => {
        const [title, detail] = SKELETON_WIDTHS[index % SKELETON_WIDTHS.length]
        return (
          <VStack key={index} spacing={0}>
            {index > 0 ? <Hairline /> : null}
            <VStack alignment="leading" spacing={9} padding={{ vertical: 20 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Rectangle fill="tertiarySystemFill" frame={{ width: title, height: 14 }} clipShape="capsule" />
              <Rectangle fill="quaternarySystemFill" frame={{ width: detail, height: 10 }} clipShape="capsule" />
            </VStack>
          </VStack>
        )
      })}
      <Hairline />
    </VStack>
  )
}

export function lifeColor(days: number): Color {
  return days <= 1 ? "systemRed" : days <= 3 ? "systemOrange" : "systemGreen"
}

export function megabytes(bytes: number | undefined): string {
  if (bytes === undefined) return "—"
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function shortDate(value: string | undefined): string {
  if (value === undefined) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")}`
}
