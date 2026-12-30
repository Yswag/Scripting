import {
  Button,
  Circle,
  GeometryReader,
  HStack,
  Image,
  ProgressView,
  Rectangle,
  Text,
  VStack,
  ZStack,
  gradient,
  type Color,
  type ShapeStyle,
  type VirtualNode,
} from "scripting"
import { AccentWash } from "./accent"
import { loadImage } from "./images"
import { IS_MAC } from "./platform"

export const BRAND: Color = "rgba(88,86,214,1)"
export const GLASS = Number.parseInt(Device.systemVersion, 10) >= 26
export const CARD_SHAPE = { type: "rect", cornerRadius: 28, style: "continuous" } as const
export const SMOOTH = Animation.smooth({ duration: 0.35 })

const BUTTON_HEIGHT = 56

export type BadgeTone = "accent" | "success" | "warning" | "danger" | "neutral"

const BADGE: Record<BadgeTone, { tint: ShapeStyle; fill: Color; border: Color }> = {
  accent: { tint: BRAND, fill: "rgba(88,86,214,0.16)", border: "rgba(88,86,214,0.34)" },
  success: { tint: "systemGreen", fill: "rgba(52,199,89,0.16)", border: "rgba(52,199,89,0.32)" },
  warning: { tint: "systemOrange", fill: "rgba(255,149,0,0.16)", border: "rgba(255,149,0,0.34)" },
  danger: { tint: "systemRed", fill: "rgba(255,59,48,0.16)", border: "rgba(255,59,48,0.32)" },
  neutral: { tint: "secondaryLabel", fill: "rgba(142,142,147,0.14)", border: "rgba(142,142,147,0.28)" },
}

export function Backdrop({ iconPath, colors }: { iconPath?: string | null; colors?: RGBAColor[] }) {
  const image = iconPath ? loadImage(iconPath) : null
  return (
    <ZStack alignment="top" ignoresSafeArea allowsHitTesting={false} accessibilityHidden>
      <Rectangle fill="systemBackground" />
      {colors && colors.length > 0 ? <AccentWash colors={colors} /> : null}
      {image ? (
        IS_MAC ? (
          <GeometryReader>
            {(proxy) => {
              const side = Math.min(680, Math.max(300, Math.min(proxy.size.width, proxy.size.height) * 1.25))
              return (
                <ZStack alignment="top" frame={{ width: proxy.size.width, height: proxy.size.height }}>
                  <Image
                    image={image}
                    resizable
                    aspectRatio={{ contentMode: "fill" }}
                    frame={{ width: side, height: side }}
                    blur={90}
                    opacity={0.55}
                    offset={{ x: 0, y: -Math.max(40, proxy.size.height * 0.16) }}
                  />
                </ZStack>
              )
            }}
          </GeometryReader>
        ) : (
          <Image
            image={image}
            resizable
            aspectRatio={{ contentMode: "fill" }}
            frame={{ width: 420, height: 420 }}
            blur={90}
            opacity={0.55}
            offset={{ x: 0, y: -120 }}
          />
        )
      ) : null}
      <Rectangle
        fill={gradient("linear", {
          stops: [
            { color: "clear", location: 0.2 },
            { color: "systemBackground", location: 0.8 },
          ],
          startPoint: "top",
          endPoint: "bottom",
        })}
      />
    </ZStack>
  )
}

export function GlassCard({ children, spacing = 16, padding = 20 }: {
  children: VirtualNode | (VirtualNode | null)[]
  spacing?: number
  padding?: number
}) {
  return (
    <VStack
      alignment="leading"
      spacing={spacing}
      padding={padding}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      background={GLASS ? undefined : { style: "thinMaterial", shape: CARD_SHAPE }}
      glassEffect={GLASS ? { glass: UIGlass.regular(), shape: CARD_SHAPE } : undefined}
    >
      {children}
    </VStack>
  )
}

export function Badge({ tone, systemImage, text }: { tone: BadgeTone; systemImage?: string; text: string }) {
  const tokens = BADGE[tone]
  return (
    <HStack
      spacing={5}
      padding={{ horizontal: 10, vertical: 5 }}
      background={{ style: tokens.fill, shape: "capsule" }}
      border={{ style: tokens.border, width: 0.5 }}
      clipShape="capsule"
      fixedSize
    >
      {systemImage ? (
        <Image systemName={systemImage} font="caption2" fontWeight="bold" foregroundStyle={tokens.tint} />
      ) : (
        <Circle fill={tokens.tint} frame={{ width: 6, height: 6 }} />
      )}
      <Text font="caption" fontWeight="semibold" foregroundStyle={tokens.tint} lineLimit={1}>
        {text}
      </Text>
    </HStack>
  )
}

export function ActionButton({ title, systemImage, fill, foreground, disabled, busy, action }: {
  title: string
  systemImage: string
  fill: Color | null
  foreground: ShapeStyle
  disabled?: boolean
  busy?: boolean
  action: () => void
}) {
  const label = (
    <HStack spacing={8} frame={{ maxWidth: "infinity", height: BUTTON_HEIGHT }} contentShape="capsule">
      {busy ? <ProgressView controlSize="small" /> : <Image systemName={systemImage} fontWeight="semibold" foregroundStyle={foreground} />}
      <Text font="headline" foregroundStyle={foreground}>
        {title}
      </Text>
    </HStack>
  )
  return (
    <Button action={action} disabled={disabled} buttonStyle="plain" frame={{ maxWidth: "infinity" }}>
      {fill ? (
        <VStack
          frame={{ maxWidth: "infinity" }}
          background={GLASS ? undefined : { style: fill, shape: "capsule" }}
          glassEffect={GLASS ? { glass: UIGlass.regular().interactive(true).tint(fill), shape: "capsule" } : undefined}
          opacity={disabled ? 0.6 : 1}
        >
          {label}
        </VStack>
      ) : (
        <VStack
          frame={{ maxWidth: "infinity" }}
          background={GLASS ? undefined : { style: "thinMaterial", shape: "capsule" }}
          glassEffect={GLASS ? { glass: UIGlass.regular().interactive(true), shape: "capsule" } : undefined}
          opacity={disabled ? 0.6 : 1}
        >
          {label}
        </VStack>
      )}
    </Button>
  )
}
