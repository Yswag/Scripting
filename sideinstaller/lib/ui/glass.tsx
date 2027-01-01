import {
  Button, Capsule, Circle, GlassEffectContainer, HStack, RoundedRectangle, Text,
  type Color, type VirtualNode,
} from "scripting"

export type GlassShape = "circle" | "capsule" | { cornerRadius: number }

export interface GlassSurfaceOptions {
  interactive?: boolean
  tint?: Color
  fallbackFill?: Color
  fallbackStroke?: Color
  strokeOpacity?: number
}

let override: boolean | null = null

export function setLiquidGlassOverride(value: boolean | null): void {
  override = value
}

export function liquidGlassAvailable(): boolean {
  if (override !== null) return override
  const version: string = typeof Device !== "undefined" && typeof Device.systemVersion === "string"
    ? Device.systemVersion
    : ""
  const major: number = Number.parseInt(version.split(".")[0] ?? "", 10)
  return Number.isFinite(major) && major >= 26 && typeof (globalThis as { UIGlass?: unknown }).UIGlass !== "undefined"
}

export function GlassGroup({ spacing = 10, children }: { spacing?: number, children: VirtualNode }) {
  if (liquidGlassAvailable()) return <GlassEffectContainer spacing={spacing}>{children}</GlassEffectContainer>
  return <>{children}</>
}

export function glassSurface(shape: GlassShape, options: GlassSurfaceOptions = {}): Record<string, unknown> {
  if (liquidGlassAvailable()) {
    let material: UIGlass = UIGlass.regular()
    if (options.interactive === true) material = material.interactive()
    if (options.tint !== undefined) material = material.tint(options.tint)
    const resolved = shape === "circle" || shape === "capsule"
      ? shape
      : { type: "rect" as const, cornerRadius: shape.cornerRadius, style: "continuous" as const }
    return { glassEffect: { glass: material, shape: resolved } }
  }
  const fill: Color = options.fallbackFill ?? "secondarySystemGroupedBackground"
  const stroke: Color = options.fallbackStroke ?? "separator"
  const strokeOpacity: number = options.strokeOpacity ?? 0.55
  if (shape === "circle") {
    return {
      background: <Circle fill={fill} />,
      overlay: <Circle stroke={{ shapeStyle: stroke, strokeStyle: { lineWidth: 0.5 } }} opacity={strokeOpacity} />,
    }
  }
  if (shape === "capsule") {
    return {
      background: <Capsule fill={fill} />,
      overlay: <Capsule stroke={{ shapeStyle: stroke, strokeStyle: { lineWidth: 0.5 } }} opacity={strokeOpacity} />,
    }
  }
  return {
    background: <RoundedRectangle cornerRadius={shape.cornerRadius} style="continuous" fill={fill} />,
    overlay: (
      <RoundedRectangle
        cornerRadius={shape.cornerRadius}
        style="continuous"
        stroke={{ shapeStyle: stroke, strokeStyle: { lineWidth: 0.5 } }}
        opacity={strokeOpacity}
      />
    ),
  }
}

export function GlassButton({
  title,
  prominent = false,
  solid = false,
  accent,
  ink,
  size = "regular",
  wide = false,
  locked = false,
  action,
}: {
  title: string
  prominent?: boolean
  solid?: boolean
  accent?: Color
  ink?: Color
  size?: "regular" | "small"
  wide?: boolean
  locked?: boolean
  action: () => void
}) {
  if (liquidGlassAvailable() && !solid) {
    const resolvedTint: Color | undefined = prominent ? accent ?? "systemBlue" : accent
    if (size === "small") {
      return (
        <Button
          action={action}
          buttonStyle={prominent ? "glassProminent" : "glass"}
          tint={resolvedTint}
          controlSize="small"
          disabled={locked}
        >
          <Text
            font={prominent ? "footnote" : "subheadline"}
            fontWeight="semibold"
            foregroundStyle={ink}
            padding={{ horizontal: 6 }}
            fixedSize
          >
            {title}
          </Text>
        </Button>
      )
    }
    return (
      <Button
        action={action}
        buttonStyle={prominent ? "glassProminent" : "glass"}
        tint={resolvedTint}
        disabled={locked}
        frame={wide ? { maxWidth: "infinity" } : undefined}
      >
        <HStack frame={wide ? { maxWidth: "infinity", minHeight: 38 } : { minHeight: 38 }} padding={wide ? undefined : { horizontal: 16 }}>
          <Text font="headline" foregroundStyle={ink}>{title}</Text>
        </HStack>
      </Button>
    )
  }

  const fill: Color = prominent ? accent ?? "systemBlue" : "tertiarySystemFill"
  const textColor: Color = prominent ? ink ?? "white" : accent ?? "label"
  if (size === "small") {
    return (
      <Button action={action} buttonStyle="plain" disabled={locked}>
        <Text
          font={prominent ? "footnote" : "subheadline"}
          fontWeight="semibold"
          foregroundStyle={textColor}
          padding={{ horizontal: 14, vertical: 6 }}
          background={<Capsule fill={fill} />}
          opacity={locked ? 0.35 : 1}
          fixedSize
        >
          {title}
        </Text>
      </Button>
    )
  }
  return (
    <Button action={action} buttonStyle="plain" disabled={locked} frame={wide ? { maxWidth: "infinity" } : undefined}>
      <HStack
        frame={wide ? { maxWidth: "infinity", minHeight: 50 } : { minHeight: 50 }}
        padding={wide ? undefined : { horizontal: 20 }}
        background={<Capsule fill={fill} />}
        opacity={locked ? 0.35 : 1}
      >
        <Text font="headline" foregroundStyle={textColor}>{title}</Text>
      </HStack>
    </Button>
  )
}
