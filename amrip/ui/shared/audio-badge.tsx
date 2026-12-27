import { RoundedRectangle, Text, type Color } from "scripting"
import type { AudioTrait } from "../../services/catalog"

export type AudioLabel = "Atmos" | "Hi-Res" | "Lossless" | "AAC"

export function headerLabels(traits: AudioTrait[] | undefined): AudioLabel[] {
  if (traits === undefined) return []
  const stereo: AudioLabel = traits.includes("hi-res-lossless") ? "Hi-Res" : traits.includes("lossless") ? "Lossless" : "AAC"
  return traits.includes("atmos") ? ["Atmos", stereo] : [stereo]
}

export function trackLabels(traits: AudioTrait[] | undefined): AudioLabel[] {
  return headerLabels(traits).filter(label => label !== "Lossless")
}

export function AudioBadge({ label, ink }: { label: AudioLabel; ink: Color }) {
  return (
    <Text
      font="caption2"
      fontWeight="bold"
      fixedSize
      foregroundStyle={ink}
      padding={{ horizontal: 5, vertical: 2 }}
      overlay={<RoundedRectangle cornerRadius={4} stroke={ink} opacity={0.5} />}
    >
      {label}
    </Text>
  )
}
