import { VStack, HStack, Text, Rectangle } from "scripting"
import type { VirtualNode } from "scripting"
import { usePalette, fonts, layout } from "../theme"

export function UnderlineField({
  focused,
  prefix,
  trailing,
  children,
}: {
  focused: boolean
  prefix?: string
  trailing?: VirtualNode
  children: VirtualNode
}) {
  const p = usePalette()
  return (
    <VStack spacing={2} alignment="leading">
      <HStack spacing={4} frame={{ height: layout.fieldHeight }}>
        {prefix ? <Text font={fonts.mono(18)} foregroundStyle={p.muted}>{prefix}</Text> : null}
        {children}
        {trailing ?? null}
      </HStack>
      <Rectangle
        fill={focused ? p.ink : p.hairline}
        frame={{ height: 1.5, maxWidth: "infinity" }}
        animation={{ animation: Animation.easeOut(0.18), value: focused }}
      />
    </VStack>
  )
}
