import { Button, Capsule, HStack, Image, ProgressView, Rectangle, RoundedRectangle, Text, VStack, ZStack, useColorScheme, useEffect, useObservable } from "scripting"
import type { Color } from "scripting"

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

export function AppIcon({ url, file, name, size, saturation = 1, badge }: {
  url?: string
  file?: string | null
  name: string
  size: number
  saturation?: number
  badge?: string
}) {
  const icon = <IconArtwork url={url} file={file ?? undefined} name={name} size={size} saturation={saturation} />
  if (badge === undefined) return icon
  return (
    <ZStack frame={{ width: size, height: size }} overlay={{ alignment: "bottom", content: <IconBadge label={badge} size={size} /> }}>
      {icon}
    </ZStack>
  )
}

function IconArtwork({ url, file, name, size, saturation }: { url?: string, file?: string, name: string, size: number, saturation: number }) {
  const image = file !== undefined ? loadImage(file) : null
  const fallback = (
    <ZStack frame={{ width: size, height: size }}>
      <Rectangle fill="tertiarySystemFill" />
      <Text font={size * 0.42} fontWeight="semibold" fontDesign="rounded" foregroundStyle="secondaryLabel">
        {name.slice(0, 1).toUpperCase()}
      </Text>
    </ZStack>
  )
  return (
    <ZStack
      frame={{ width: size, height: size }}
      clipShape={squircle(size)}
      saturation={saturation}
      overlay={<RoundedRectangle cornerRadius={size * 0.225} style="continuous" stroke={{ shapeStyle: "separator", strokeStyle: { lineWidth: 0.5 } }} />}
    >
      {image !== null
        ? <Image image={image} resizable scaleToFill frame={{ width: size, height: size }} />
        : url !== undefined
          ? <Image imageUrl={url} placeholder={fallback} resizable scaleToFill frame={{ width: size, height: size }} />
          : fallback}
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

export interface ReadoutCell {
  label: string
  value: string
  warn?: boolean
  fills?: boolean
  action?: () => void
}

function ReadoutValue({ cell, leading, trailing, compact }: { cell: ReadoutCell, leading: number, trailing: number, compact: boolean }) {
  const body = (
    <VStack
      alignment="leading"
      spacing={5}
      padding={{ leading, trailing }}
      frame={compact ? undefined : { maxWidth: "infinity", alignment: "leading" }}
      fixedSize={compact}
      contentShape="rect"
    >
      <Caption>{cell.label}</Caption>
      <Text font="subheadline" fontWeight="semibold" monospacedDigit lineLimit={1} minScaleFactor={0.85} truncationMode="middle" foregroundStyle={cell.warn === true ? "systemOrange" : "label"}>
        {cell.value}
      </Text>
    </VStack>
  )
  if (cell.action === undefined) return body
  return <Button action={cell.action} buttonStyle="plain">{body}</Button>
}

export function Readout({ cells }: { cells: ReadoutCell[] }) {
  const weighted = cells.some(cell => cell.fills === true)
  return (
    <HStack alignment="top" spacing={0}>
      {cells.map((cell, index) => {
        const compact = weighted && cell.fills !== true
        return (
          <HStack key={cell.label} spacing={0} frame={compact ? undefined : { maxWidth: "infinity" }}>
            {index > 0 ? <Rectangle fill="separator" frame={{ width: 0.5, height: 34 }} /> : null}
            <ReadoutValue
              cell={cell}
              leading={index > 0 ? 14 : 0}
              trailing={weighted && index < cells.length - 1 ? 14 : 0}
              compact={compact}
            />
          </HStack>
        )
      })}
    </HStack>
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

export function DayGauge({ days, color, total = 7 }: { days: number, color: Color, total?: number }) {
  return (
    <HStack spacing={3} alignment="bottom">
      {Array.from({ length: total }, (_, index) => (
        <Rectangle
          key={index}
          fill={index < days ? color : "quaternaryLabel"}
          frame={{ width: 4, height: 18 }}
          clipShape="capsule"
        />
      ))}
    </HStack>
  )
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
