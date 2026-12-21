import { resolveMessageTarget } from "./target"
import { collectPost, largestSize, sizeCovering } from "./messages"
import { loadFileMethods } from "./mtcute"

export type PostKind = "text" | "photo" | "video" | "gif" | "audio" | "voice" | "sticker" | "file" | "other" | "album"

export interface PostSummary {
  channelTitle: string | null
  text: string
  kind: PostKind
  count: number
  bytes: number
  duration: number | null
  spoiler: boolean
  hasThumb: boolean
}

export interface PostLookup {
  summary: PostSummary
  downloadThumb: (() => Promise<Uint8Array>) | null
}

interface ThumbSource {
  location: any
  dcId: number
  size: number
}

interface MediaFacts {
  kind: Exclude<PostKind, "text" | "album">
  bytes: number
  duration: number | null
  label: string
  thumb: ThumbSource | null
  spoiler: boolean
}

const THUMB_EDGE = 216

function toNumber(v: any): number {
  return typeof v === "number" ? v : Number(String(v))
}

function documentKind(attributes: any[]): MediaFacts["kind"] {
  const has = (name: string) => attributes.some((a) => a._ === name)
  const audio = attributes.find((a) => a._ === "documentAttributeAudio")
  if (has("documentAttributeSticker")) return "sticker"
  if (has("documentAttributeAnimated")) return "gif"
  if (has("documentAttributeVideo")) return "video"
  if (audio) return audio.voice ? "voice" : "audio"
  return "file"
}

function documentLabel(attributes: any[]): string {
  const audio = attributes.find((a) => a._ === "documentAttributeAudio")
  if (audio && !audio.voice) {
    const line = [audio.performer, audio.title].filter(Boolean).join(" — ")
    if (line) return line
  }
  return attributes.find((a) => a._ === "documentAttributeFilename")?.fileName ?? ""
}

function mediaFacts(media: any): MediaFacts | null {
  if (!media || media._ === "messageMediaEmpty" || media._ === "messageMediaWebPage") return null
  if (media._ === "messageMediaPhoto" && media.photo?._ === "photo") {
    const photo = media.photo
    const thumb = sizeCovering(photo.sizes, THUMB_EDGE)
    return {
      kind: "photo",
      bytes: largestSize(photo.sizes)?.size ?? 0,
      duration: null,
      label: "",
      spoiler: !!media.spoiler,
      thumb: thumb
        ? {
            location: {
              _: "inputPhotoFileLocation",
              id: photo.id,
              accessHash: photo.accessHash,
              fileReference: photo.fileReference,
              thumbSize: thumb.type,
            },
            dcId: photo.dcId,
            size: thumb.size,
          }
        : null,
    }
  }
  if (media._ === "messageMediaDocument" && media.document?._ === "document") {
    const doc = media.document
    const attributes: any[] = doc.attributes ?? []
    const timed = attributes.find((a) => a._ === "documentAttributeVideo" || a._ === "documentAttributeAudio")
    const thumb = sizeCovering(doc.thumbs ?? [], THUMB_EDGE)
    return {
      kind: documentKind(attributes),
      bytes: toNumber(doc.size),
      duration: timed?.duration != null ? Math.round(timed.duration) : null,
      label: documentLabel(attributes),
      spoiler: !!media.spoiler,
      thumb: thumb
        ? {
            location: {
              _: "inputDocumentFileLocation",
              id: doc.id,
              accessHash: doc.accessHash,
              fileReference: doc.fileReference,
              thumbSize: thumb.type,
            },
            dcId: doc.dcId,
            size: thumb.size,
          }
        : null,
    }
  }
  return { kind: "other", bytes: 0, duration: null, label: "", thumb: null, spoiler: false }
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }
  return out
}

function thumbDownloader(client: any, src: ThumbSource): () => Promise<Uint8Array> {
  return async () => {
    const fm = await loadFileMethods()
    const chunks: Uint8Array[] = []
    for await (const c of fm.downloadAsIterable(client, src.location, { dcId: src.dcId, fileSize: src.size })) chunks.push(c)
    return concat(chunks)
  }
}

export async function lookupPost(client: any, linkInput: string): Promise<PostLookup> {
  const target = await resolveMessageTarget(client, linkInput)
  const messages = await collectPost(client, target)
  const facts = messages.map((m) => mediaFacts(m.media)).filter((f): f is MediaFacts => f !== null)
  const caption = messages.find((m) => m.message)?.message ?? ""
  const first = facts[0] ?? null
  const kinds = new Set(facts.map((f) => f.kind))
  const kind: PostKind = !first ? "text" : facts.length > 1 && kinds.size > 1 ? "album" : first.kind
  const thumb = facts.find((f) => f.thumb)?.thumb ?? null
  return {
    summary: {
      channelTitle: target.title,
      text: caption || (facts.length === 1 ? first!.label : ""),
      kind,
      count: Math.max(facts.length, 1),
      bytes: facts.reduce((n, f) => n + f.bytes, 0),
      duration: facts.length === 1 ? first!.duration : null,
      spoiler: facts.some((f) => f.spoiler),
      hasThumb: thumb !== null,
    },
    downloadThumb: thumb ? thumbDownloader(client, thumb) : null,
  }
}
