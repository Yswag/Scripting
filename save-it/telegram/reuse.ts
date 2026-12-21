import { resolveMessageTarget } from "./target"
import { collectPost } from "./messages"
import { randomLong, newMessageIds } from "./ids"
import { destinationPeer, destinationReplyTo, type Destination } from "./destination"
import { mediaToInput, portableEntities } from "./media"
import { TelegramError } from "./errors"

export interface ReuseOutcome {
  kind: string
  messageId: number
  savedIds: number[]
}

function reusableMedia(message: any): any | null {
  const media = message?.media
  if (!media || media._ === "messageMediaEmpty" || media._ === "messageMediaWebPage") return null
  if (media._ === "messageMediaPhoto" && media.photo?._ !== "photo") throw new TelegramError("mediaGone")
  if (media._ === "messageMediaDocument" && media.document?._ !== "document") throw new TelegramError("mediaGone")
  return mediaToInput(media, !!media.spoiler)
}

export async function reuseLink(client: any, linkInput: string, dest: Destination | null): Promise<ReuseOutcome> {
  const peer = destinationPeer(dest)
  const replyTo = destinationReplyTo(dest)
  const target = await resolveMessageTarget(client, linkInput)
  const messages = await collectPost(client, target)
  const head = messages[0]
  const outcome = (res: any): ReuseOutcome => ({
    kind: target.kind,
    messageId: target.messageId,
    savedIds: newMessageIds(res),
  })
  const entries = messages.map((message) => ({ message, media: reusableMedia(message) })).filter((e) => e.media)

  try {
    if (entries.length === 0) {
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

    if (entries.length === 1) {
      const only = entries[0]!
      return outcome(
        await client.call({
          _: "messages.sendMedia",
          peer,
          replyTo,
          media: only.media,
          message: only.message.message ?? "",
          entities: portableEntities(only.message.entities),
          invertMedia: !!only.message.invertMedia,
          randomId: randomLong(),
        }),
      )
    }

    const multiMedia = entries.map((e) => ({
      _: "inputSingleMedia",
      media: e.media,
      randomId: randomLong(),
      message: e.message.message ?? "",
      entities: portableEntities(e.message.entities),
    }))
    return outcome(
      await client.call({ _: "messages.sendMultiMedia", peer, replyTo, multiMedia, invertMedia: !!head.invertMedia }),
    )
  } catch (e: unknown) {
    if (e instanceof TelegramError) throw e
    if (/CHAT_FORWARDS_RESTRICTED|content protection|FILE_REFERENCE_(EXPIRED|INVALID)|File ref expired|MEDIA_EMPTY/.test(String(e))) {
      throw new TelegramError("referenceExpired")
    }
    throw e
  }
}
