import { HStack, Image, RoundedRectangle, Spacer, Text, VStack, type VirtualNode } from "scripting"
import { Caption, type Palette } from "./design"

export const PLATE_ICON = 76

export function PlateCornerLabel({ title, systemImage, strong = false }: { title: string, systemImage?: string, strong?: boolean }) {
  return (
    <HStack spacing={4} contentShape="rect" padding={{ vertical: 4, leading: 8 }}>
      <Caption color={strong ? "label" : "secondaryLabel"}>{title}</Caption>
      {systemImage === undefined ? null : <Image systemName={systemImage} font={9} fontWeight="bold" foregroundStyle="tertiaryLabel" />}
    </HStack>
  )
}

export function Plate({ palette, artwork, corner, name, note, button }: {
  palette: Palette | null
  artwork: VirtualNode
  corner: VirtualNode
  name: string
  note: string
  button: VirtualNode
}) {
  return (
    <VStack
      alignment="leading"
      spacing={0}
      padding={22}
      frame={{ height: 300 }}
      background={
        <RoundedRectangle
          cornerRadius={30}
          style="continuous"
          fill={palette === null ? "secondarySystemFill" : palette.fill}
          opacity={palette === null ? 0.6 : 0.1}
        />
      }
      containerRelativeFrame={{ axes: "horizontal", count: 10, span: 9, spacing: 14 }}
    >
      <HStack alignment="top">
        {artwork}
        <Spacer />
        {corner}
      </HStack>
      <Spacer />
      <Text font={28} fontWeight="bold" kerning={-0.6} lineLimit={2} minScaleFactor={0.7}>{name}</Text>
      <Text font="subheadline" foregroundStyle="secondaryLabel" monospacedDigit lineLimit={2} truncationMode="middle" padding={{ top: 4, bottom: 18 }}>{note}</Text>
      {button}
    </VStack>
  )
}
