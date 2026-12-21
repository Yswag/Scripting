import { TelegramError } from "./errors"

export function mediaToInput(media: any, spoiler: boolean): any {
  if (media?._ === "messageMediaPhoto" && media.photo?._ === "photo") {
    const p = media.photo
    return {
      _: "inputMediaPhoto",
      id: { _: "inputPhoto", id: p.id, accessHash: p.accessHash, fileReference: p.fileReference },
      spoiler,
    }
  }
  if (media?._ === "messageMediaDocument" && media.document?._ === "document") {
    const d = media.document
    return {
      _: "inputMediaDocument",
      id: { _: "inputDocument", id: d.id, accessHash: d.accessHash, fileReference: d.fileReference },
      spoiler,
    }
  }
  throw new TelegramError("uploadNoMedia")
}

export function portableEntities(entities: any[] | undefined): any[] | undefined {
  if (!entities?.length) return undefined
  return entities.map((e) =>
    e._ === "messageEntityMentionName"
      ? { _: "messageEntityTextUrl", offset: e.offset, length: e.length, url: `tg://user?id=${e.userId}` }
      : e,
  )
}
