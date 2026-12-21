import { ZStack, Text, RoundedRectangle, useEffect, useState } from "scripting"
import { usePalette, fonts } from "../theme"
import { t } from "../i18n"

const SIZE = 120

export function Seal({ onLanded }: { onLanded?: () => void }) {
  const p = usePalette()
  const s = t().main
  const [landed, setLanded] = useState(false)
  useEffect(() => {
    setLanded(true)
    const timer = setTimeout(() => onLanded?.(), 380)
    return () => clearTimeout(timer)
  }, [])
  return (
    <ZStack
      frame={{ width: SIZE, height: SIZE }}
      scaleEffect={landed ? 1 : 1.8}
      rotationEffect={landed ? -5 : 0}
      opacity={landed ? 1 : 0}
      animation={{ animation: Animation.spring({ response: 0.45, dampingFraction: 0.62 }), value: landed }}
      accessibilityLabel={s.sealLabel}
    >
      <RoundedRectangle cornerRadius={16} fill={p.vermilion} frame={{ width: SIZE, height: SIZE }} />
      <RoundedRectangle cornerRadius={10} fill={p.paper} frame={{ width: SIZE - 14, height: SIZE - 14 }} />
      <RoundedRectangle cornerRadius={8} fill={p.vermilion} frame={{ width: SIZE - 20, height: SIZE - 20 }} />
      <Text font={fonts.title(52)} foregroundStyle={p.paper}>{s.seal}</Text>
    </ZStack>
  )
}
