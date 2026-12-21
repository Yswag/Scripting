import { Button, ZStack, VStack, Text, Rectangle, RoundedRectangle, useEffect, useState } from "scripting"
import type { Color } from "scripting"
import { usePalette, fonts, layout } from "../theme"

function ProgressPulse({ color }: { color: Color }) {
  const [bright, setBright] = useState(false)
  useEffect(() => {
    setBright(true)
  }, [])
  return (
    <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "bottom" }}>
      <Rectangle
        fill={color}
        frame={{ maxWidth: "infinity", height: 2 }}
        opacity={bright ? 0.9 : 0.2}
        animation={{ animation: Animation.smooth({ duration: 0.8 }).repeatForever(true), value: bright }}
      />
    </VStack>
  )
}

function ProgressFill({ color, fraction }: { color: Color; fraction: number }) {
  return (
    <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "bottom" }}>
      <Rectangle
        fill={color}
        frame={{ maxWidth: "infinity", height: 2 }}
        scaleEffect={{ x: Math.max(0, Math.min(1, fraction)), y: 1, anchor: "leading" }}
        animation={{ animation: Animation.smooth({ duration: 0.3 }), value: fraction }}
      />
    </VStack>
  )
}

export function Cta({
  title,
  enabled,
  busy,
  progress,
  onPress,
}: {
  title: string
  enabled: boolean
  busy: boolean
  progress?: number | null
  onPress: () => void
}) {
  const p = usePalette()
  const active = enabled && !busy
  return (
    <ZStack
      frame={{ maxWidth: "infinity", height: layout.ctaHeight }}
      opacity={enabled || busy ? (busy ? 0.75 : 1) : 0.2}
      clipShape={{ type: "rect", cornerRadius: 2 }}
      overlay={
        <Button
          action={onPress}
          buttonStyle="plain"
          allowsHitTesting={active}
          accessibilityLabel={title}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        >
          <Rectangle
            fill="rgba(0,0,0,0.001)"
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            contentShape="rect"
          />
        </Button>
      }
    >
      <RoundedRectangle cornerRadius={2} fill={p.ink} frame={{ maxWidth: "infinity", maxHeight: "infinity" }} />
      <Text font={fonts.ping(17, "Semibold")} foregroundStyle={p.paper}>{title}</Text>
      {busy ? (
        progress == null ? <ProgressPulse color={p.paper} /> : <ProgressFill color={p.paper} fraction={progress} />
      ) : null}
    </ZStack>
  )
}
