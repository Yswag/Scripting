import { parseTelegramLink } from "./links"
import { getLongCtor } from "./mtcute"
import { TelegramError } from "./errors"
import { walkDialogChats } from "./dialogs"
import { cachedChannelHash, rememberChannelHash } from "./channel-hashes"

export interface MessageTarget {
  kind: string
  messageId: number
  peer: any
  title: string | null
  single: boolean
}

interface ResolvedPeer {
  peer: any
  title: string | null
}

function channelPeer(channel: any): any {
  return { _: "inputPeerChannel", channelId: channel.id, accessHash: channel.accessHash }
}

async function channelById(client: any, channelId: number, accessHash: any): Promise<any | null> {
  try {
    const res = await client.call({ _: "channels.getChannels", id: [{ _: "inputChannel", channelId, accessHash }] })
    const chats = res?.chats ?? []
    if (chats.some((c: any) => c._ === "channelForbidden")) throw new TelegramError("peerForbidden", String(channelId))
    return chats.find((c: any) => c._ === "channel") ?? null
  } catch (e: unknown) {
    if (String(e).includes("CHANNEL_INVALID")) return null
    throw e
  }
}

const LINKED_BATCH = 5

async function findLinkedGroup(client: any, groupId: number, linkedChannels: any[]): Promise<any | null> {
  for (let i = 0; i < linkedChannels.length; i += LINKED_BATCH) {
    const batch = linkedChannels.slice(i, i + LINKED_BATCH)
    const results = await Promise.all(
      batch.map((c) =>
        client
          .call({ _: "channels.getFullChannel", channel: { _: "inputChannel", channelId: c.id, accessHash: c.accessHash } })
          .catch(() => null),
      ),
    )
    for (const res of results) {
      if (res?.fullChat?.linkedChatId !== groupId) continue
      const group = (res.chats ?? []).find((g: any) => g._ === "channel" && g.id === groupId)
      if (group) return group
    }
  }
  return null
}

async function dialogChannel(client: any, channelId: number): Promise<any | null> {
  let found: any = null
  const linkedChannels: any[] = []
  await walkDialogChats(client, (chat, inDialogs) => {
    if (chat._ !== "channel") return false
    if (chat.id === channelId) {
      found = chat
      return true
    }
    if (inDialogs && chat.broadcast && chat.hasLink) linkedChannels.push(chat)
    return false
  })
  return found ?? (await findLinkedGroup(client, channelId, linkedChannels))
}

async function privateChannel(client: any, channelId: number): Promise<ResolvedPeer> {
  const channel =
    (await channelById(client, channelId, cachedChannelHash(channelId) ?? new (getLongCtor())(0, 0, false))) ??
    (await dialogChannel(client, channelId))
  if (!channel) throw new TelegramError("peerNotFound", String(channelId))
  rememberChannelHash(channelId, channel.accessHash)
  return { peer: channelPeer(channel), title: channel.title || null }
}

async function resolvePeer(client: any, parsed: any): Promise<ResolvedPeer> {
  if (parsed.kind === "channelPost") {
    const res = await client.call({ _: "contacts.resolveUsername", username: parsed.username })
    const channel = (res?.chats ?? []).find((c: any) => c._ === "channel")
    if (channel) return { peer: channelPeer(channel), title: channel.title || null }
    if ((res?.users ?? []).some((u: any) => u._ === "user")) throw new TelegramError("notMessageLink", parsed.username)
    throw new TelegramError("peerNotFound", parsed.username)
  }
  if (parsed.kind === "privatePost") return privateChannel(client, parsed.channelId)
  throw new TelegramError("notMessageLink", parsed.kind)
}

function parseMessageLink(linkInput: string): any {
  const parsed = parseTelegramLink(linkInput)
  if (!parsed || parsed.kind === "invite" || parsed.kind === "peer") throw new TelegramError("notMessageLink", parsed?.kind)
  return parsed
}

async function discussionPeer(client: any, peer: any, postId: number): Promise<any> {
  const res = await client.call({ _: "messages.getDiscussionMessage", peer, msgId: postId })
  const groupId = (res?.messages ?? []).find((m: any) => m.peerId?._ === "peerChannel")?.peerId.channelId
  const group = (res?.chats ?? []).find((c: any) => c._ === "channel" && c.id === groupId)
  if (!group) throw new TelegramError("messageNotFound", String(postId))
  return channelPeer(group)
}

export async function resolveMessageTarget(client: any, linkInput: string): Promise<MessageTarget> {
  const parsed = parseMessageLink(linkInput)
  const { peer, title } = await resolvePeer(client, parsed)
  const single = !!parsed.single
  if (!parsed.commentId) return { kind: parsed.kind, messageId: parsed.messageId, peer, title, single }
  const group = await discussionPeer(client, peer, parsed.messageId)
  return { kind: parsed.kind, messageId: parsed.commentId, peer: group, title, single }
}
