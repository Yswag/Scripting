import type { MediaRef } from "./catalog"

export function mediaKey({ type, id, library }: Pick<MediaRef, "type" | "id" | "library">): string {
  return `${type}:${library ? "library" : "catalog"}:${id}`
}

export function mediaKeys(media: MediaRef): string[] {
  const own = mediaKey(media)
  return media.library && media.catalogId ? [own, mediaKey({ type: media.type, id: media.catalogId, library: false })] : [own]
}
