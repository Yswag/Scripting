import type { AudioTrait, MediaRef } from "../../services/catalog"
import type { AudioQuality } from "../../services/hls"
import { AUDIO_QUALITIES } from "../../services/settings"
import { strings } from "../i18n"

export function availableQualities(media: MediaRef[]): AudioQuality[] {
  const known = media
    .map(ref => ref.audioTraits)
    .filter((traits): traits is AudioTrait[] => traits !== undefined)
  if (known.length === 0) return AUDIO_QUALITIES
  const lossless = known.every(traits => traits.includes("lossless") || traits.includes("hi-res-lossless"))
  const atmos = known.every(traits => traits.includes("atmos"))
  return AUDIO_QUALITIES.filter(quality => {
    if (quality === "lossless") return lossless
    if (quality === "atmos") return atmos
    return true
  })
}

export async function askQuality(media: MediaRef[]): Promise<AudioQuality | null> {
  const t = strings().settings
  const options = availableQualities(media)
  const chosen: unknown = await Dialog.actionSheet({
    title: t.quality,
    actions: options.map(quality => ({ label: t[quality] })),
  })
  return typeof chosen === "number" ? options[chosen] ?? null : null
}
