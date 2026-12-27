import { HStack, ZStack, type Color, type VirtualNode } from "scripting"
import type { Paint } from "./paint"

export interface FilledProps {
  width: number
  minHeight: number
  fraction: number | null
  paint: Paint
  render: (ink: Color) => VirtualNode
}

export function Filled({ width, minHeight, fraction, paint, render }: FilledProps) {
  const layer = (background: Color, ink: Color): VirtualNode => (
    <HStack spacing={0} frame={{ minWidth: width, maxWidth: width, minHeight, alignment: "leading" }} background={background}>
      {render(ink)}
    </HStack>
  )
  const filled = fraction === null ? 0 : width * Math.max(0, Math.min(1, fraction))
  return (
    <ZStack
      alignment="leading"
      overlay={{
        alignment: "leading",
        content: (
          <HStack
            spacing={0}
            frame={{ width: filled, alignment: "leading" }}
            clipped
            opacity={fraction === null ? 0 : 1}
            animation={{ animation: Animation.linear(0.2), value: filled }}
            accessibilityHidden
          >
            {fraction === null ? null : layer(paint.ink, paint.background)}
          </HStack>
        ),
      }}
    >
      {layer(paint.background, paint.ink)}
    </ZStack>
  )
}
