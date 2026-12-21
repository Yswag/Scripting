import { getLongCtor } from "./mtcute"
import { walkDialogChats } from "./dialogs"

export interface Destination {
  kind: "channel" | "chat"
  id: number
  accessHash: string
  title: string
  topicId?: number
  topicTitle?: string
}

export interface DestinationChoice {
  kind: "channel" | "chat"
  id: number
  accessHash: string
  title: string
  forum: boolean
}

export interface TopicChoice {
  id: number
  title: string
}

const KEY = "telegram.destination"
const GENERAL_TOPIC = 1

export function loadDestination(): Destination | null {
  try {
    const raw = Storage.get<string>(KEY)
    return raw ? (JSON.parse(raw) as Destination) : null
  } catch {
    return null
  }
}

export function storeDestination(dest: Destination | null): void {
  try {
    if (dest) Storage.set(KEY, JSON.stringify(dest))
    else Storage.remove(KEY)
  } catch {}
}

function toLong(value: string): any {
  return getLongCtor().fromString(value)
}

export function destinationPeer(dest: Destination | null): any {
  if (!dest) return { _: "inputPeerSelf" }
  if (dest.kind === "chat") return { _: "inputPeerChat", chatId: dest.id }
  return { _: "inputPeerChannel", channelId: dest.id, accessHash: toLong(dest.accessHash) }
}

export function destinationTopic(dest: Destination | null): number | undefined {
  const topic = dest?.topicId
  return topic && topic !== GENERAL_TOPIC ? topic : undefined
}

export function destinationReplyTo(dest: Destination | null): any {
  const topic = destinationTopic(dest)
  return topic ? { _: "inputReplyToMessage", replyToMsgId: topic, topMsgId: topic } : undefined
}

function canPost(chat: any): DestinationChoice | null {
  if (chat._ === "channel") {
    if (chat.left) return null
    if (chat.broadcast) {
      if (!chat.creator && !chat.adminRights?.postMessages) return null
    } else if (!chat.creator && !chat.adminRights) {
      if (chat.bannedRights?.sendMessages || chat.defaultBannedRights?.sendMessages) return null
    }
    return {
      kind: "channel",
      id: chat.id,
      accessHash: String(chat.accessHash),
      title: chat.title,
      forum: !!chat.forum,
    }
  }
  if (chat._ === "chat") {
    if (chat.left || chat.deactivated || chat.migratedTo) return null
    if (!chat.creator && !chat.adminRights && chat.defaultBannedRights?.sendMessages) return null
    return { kind: "chat", id: chat.id, accessHash: "0", title: chat.title, forum: false }
  }
  return null
}

export async function listDestinations(client: any): Promise<DestinationChoice[]> {
  const out: DestinationChoice[] = []
  await walkDialogChats(client, (chat, inDialogs) => {
    const choice = inDialogs ? canPost(chat) : null
    if (choice) out.push(choice)
  })
  return out
}

export async function listTopics(client: any, choice: DestinationChoice): Promise<TopicChoice[]> {
  const res = await client.call({
    _: "messages.getForumTopics",
    peer: destinationPeer({ ...choice }),
    offsetDate: 0,
    offsetId: 0,
    offsetTopic: 0,
    limit: 100,
  })
  return (res?.topics ?? [])
    .filter((t: any) => t._ === "forumTopic" && !t.closed)
    .map((t: any) => ({ id: t.id, title: t.title }))
}
