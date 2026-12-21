import { resolveMessageTarget } from "./target"
import { collectPost, largestSize } from "./messages"
import { randomLong, newMessageIds } from "./ids"
import { loadFileMethods, type FileMethods } from "./mtcute"
import { destinationPeer, destinationReplyTo, type Destination } from "./destination"
import { mediaToInput, portableEntities } from "./media"
import { TelegramError } from "./errors"

export interface TransferProgress {
  done: number
  total: number
}

export interface ReuploadOutcome {
  kind: string
  messageId: number
  savedIds: number[]
}

interface FileSource {
  location: any
  dcId: number
  size: number
  fileName?: string
  mime?: string
}

interface MediaSource {
  kind: "photo" | "document"
  file: FileSource
  thumb: FileSource | null
  mime: string
  attributes: any[]
  spoiler: boolean
}

function toNumber(v: any): number {
  return typeof v === "number" ? v : Number(String(v))
}

function uploadAttributes(attributes: any[]): any[] {
  const out: any[] = []
  for (const a of attributes) {
    if (a._ === "documentAttributeFilename") {
      out.push({ _: a._, fileName: a.fileName })
    } else if (a._ === "documentAttributeVideo") {
      out.push({
        _: a._,
        duration: a.duration ?? 0,
        w: a.w ?? 0,
        h: a.h ?? 0,
        supportsStreaming: !!a.supportsStreaming,
        roundMessage: !!a.roundMessage,
      })
    } else if (a._ === "documentAttributeAudio") {
      out.push({ _: a._, voice: !!a.voice, duration: a.duration ?? 0, title: a.title, performer: a.performer, waveform: a.waveform })
    } else if (a._ === "documentAttributeAnimated") {
      out.push({ _: a._ })
    } else if (a._ === "documentAttributeSticker") {
      out.push({ _: a._, stickerset: { _: "inputStickerSetEmpty" }, alt: a.alt ?? "" })
    } else if (a._ === "documentAttributeImageSize") {
      out.push({ _: a._, w: a.w, h: a.h })
    }
  }
  return out
}

function describeMedia(media: any): MediaSource | null {
  if (!media || media._ === "messageMediaEmpty" || media._ === "messageMediaWebPage") return null
  if (media._ === "messageMediaPhoto") {
    const photo = media.photo
    const best = photo?._ === "photo" ? largestSize(photo.sizes) : null
    if (!best) throw new TelegramError("mediaGone")
    return {
      kind: "photo",
      file: {
        location: {
          _: "inputPhotoFileLocation",
          id: photo.id,
          accessHash: photo.accessHash,
          fileReference: photo.fileReference,
          thumbSize: best.type,
        },
        dcId: photo.dcId,
        size: best.size,
      },
      thumb: null,
      mime: "image/jpeg",
      attributes: [],
      spoiler: !!media.spoiler,
    }
  }
  if (media._ === "messageMediaDocument") {
    const doc = media.document
    if (doc?._ !== "document") throw new TelegramError("mediaGone")
    const docRef = { id: doc.id, accessHash: doc.accessHash, fileReference: doc.fileReference }
    const name = (doc.attributes ?? []).find((a: any) => a._ === "documentAttributeFilename")?.fileName
    const thumbSize = largestSize(doc.thumbs ?? [])
    return {
      kind: "document",
      file: {
        location: { _: "inputDocumentFileLocation", ...docRef, thumbSize: "" },
        dcId: doc.dcId,
        size: toNumber(doc.size),
        fileName: name,
        mime: doc.mimeType,
      },
      thumb: thumbSize
        ? {
            location: { _: "inputDocumentFileLocation", ...docRef, thumbSize: thumbSize.type },
            dcId: doc.dcId,
            size: thumbSize.size,
            fileName: "thumb.jpg",
            mime: "image/jpeg",
          }
        : null,
      mime: doc.mimeType,
      attributes: uploadAttributes(doc.attributes ?? []),
      spoiler: !!media.spoiler,
    }
  }
  throw new TelegramError("reuploadUnsupported")
}

function iterableReader(iter: AsyncIterable<Uint8Array>): { read: (into: Uint8Array) => Promise<number> } {
  const it = iter[Symbol.asyncIterator]()
  let pending: Uint8Array = new Uint8Array(0)
  return {
    async read(into: Uint8Array): Promise<number> {
      while (pending.length === 0) {
        const next = await it.next()
        if (next.done) return 0
        pending = next.value
      }
      const n = Math.min(into.length, pending.length)
      into.set(pending.subarray(0, n))
      pending = pending.subarray(n)
      return n
    },
  }
}

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new Error("cancelled")
}

async function relayFile(
  client: any,
  fm: FileMethods,
  src: FileSource,
  onBytes: (n: number) => void,
  signal: AbortSignal | undefined,
): Promise<any> {
  throwIfCancelled(signal)
  const chunks = fm.downloadAsIterable(client, src.location, { dcId: src.dcId, fileSize: src.size, abortSignal: signal })
  let reported = 0
  const { inputFile } = await fm.uploadFile(client, {
    file: iterableReader(chunks),
    fileSize: src.size,
    fileName: src.fileName,
    fileMime: src.mime,
    abortSignal: signal,
    progressCallback: (uploaded: number) => {
      onBytes(uploaded - reported)
      reported = uploaded
    },
  })
  return inputFile
}

async function uploadedMedia(
  client: any,
  fm: FileMethods,
  src: MediaSource,
  onBytes: (n: number) => void,
  signal: AbortSignal | undefined,
): Promise<any> {
  const file = await relayFile(client, fm, src.file, onBytes, signal)
  if (src.kind === "photo") return { _: "inputMediaUploadedPhoto", file, spoiler: src.spoiler }
  const thumb = src.thumb ? await relayFile(client, fm, src.thumb, onBytes, signal) : undefined
  const isVideo = src.attributes.some((a) => a._ === "documentAttributeVideo")
  const isAnimated = src.attributes.some((a) => a._ === "documentAttributeAnimated")
  return {
    _: "inputMediaUploadedDocument",
    file,
    thumb,
    mimeType: src.mime,
    attributes: src.attributes,
    nosoundVideo: isVideo && !isAnimated,
    spoiler: src.spoiler,
  }
}


function sumSizes(sources: MediaSource[]): number {
  let total = 0
  for (const s of sources) total += s.file.size + (s.thumb?.size ?? 0)
  return total
}

export async function reuploadLink(
  client: any,
  linkInput: string,
  dest: Destination | null,
  onProgress?: (p: TransferProgress) => void,
  signal?: AbortSignal,
): Promise<ReuploadOutcome> {
  const peer = destinationPeer(dest)
  const replyTo = destinationReplyTo(dest)
  const target = await resolveMessageTarget(client, linkInput)
  const messages = await collectPost(client, target)
  const outcome = (res: any): ReuploadOutcome => ({
    kind: target.kind,
    messageId: target.messageId,
    savedIds: newMessageIds(res),
  })

  const sources = messages.map((m) => describeMedia(m.media))
  const head = messages[0]

  if (sources.every((s) => s === null)) {
    if (!head.message) throw new TelegramError("nothingToSave")
    return outcome(
      await client.call({
        _: "messages.sendMessage",
        peer,
        replyTo,
        message: head.message,
        entities: portableEntities(head.entities),
        noWebpage: head.media?._ !== "messageMediaWebPage",
        invertMedia: !!head.invertMedia,
        randomId: randomLong(),
      }),
    )
  }

  const media = sources.filter((s): s is MediaSource => s !== null)
  const captioned = messages.filter((_, i) => sources[i] !== null)
  const fm = await loadFileMethods()
  const total = sumSizes(media)
  let done = 0
  const onBytes = (n: number) => {
    done += n
    onProgress?.({ done: Math.min(done, total), total })
  }
  onProgress?.({ done: 0, total })

  if (media.length === 1) {
    const msg = captioned[0]
    const uploaded = await uploadedMedia(client, fm, media[0], onBytes, signal)
    throwIfCancelled(signal)
    return outcome(
      await client.call({
        _: "messages.sendMedia",
        peer,
        replyTo,
        media: uploaded,
        message: msg.message ?? "",
        entities: portableEntities(msg.entities),
        invertMedia: !!msg.invertMedia,
        randomId: randomLong(),
      }),
    )
  }

  const multiMedia: any[] = []
  for (let i = 0; i < media.length; i++) {
    const uploaded = await client.call({
      _: "messages.uploadMedia",
      peer,
      media: await uploadedMedia(client, fm, media[i], onBytes, signal),
    })
    multiMedia.push({
      _: "inputSingleMedia",
      media: mediaToInput(uploaded, media[i].spoiler),
      randomId: randomLong(),
      message: captioned[i].message ?? "",
      entities: portableEntities(captioned[i].entities),
    })
  }
  throwIfCancelled(signal)
  return outcome(
    await client.call({
      _: "messages.sendMultiMedia",
      peer,
      replyTo,
      multiMedia,
      invertMedia: !!head.invertMedia,
    }),
  )
}
