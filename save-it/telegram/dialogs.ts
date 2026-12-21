import { getLongCtor } from "./mtcute"

const DIALOG_PAGE = 100
const DIALOG_PAGES = 5

function peerKey(peer: any): string {
  if (peer?._ === "peerChannel") return "channel:" + peer.channelId
  if (peer?._ === "peerChat") return "chat:" + peer.chatId
  if (peer?._ === "peerUser") return "user:" + peer.userId
  return ""
}

function inputPeerFor(peer: any, chats: Map<string, any>, users: Map<string, any>): any {
  const key = peerKey(peer)
  if (peer?._ === "peerChannel") {
    const c = chats.get(key)
    return c ? { _: "inputPeerChannel", channelId: c.id, accessHash: c.accessHash } : null
  }
  if (peer?._ === "peerChat") return { _: "inputPeerChat", chatId: peer.chatId }
  if (peer?._ === "peerUser") {
    const u = users.get(key)
    return u ? { _: "inputPeerUser", userId: u.id, accessHash: u.accessHash } : null
  }
  return null
}

export async function walkDialogChats(client: any, visit: (chat: any, inDialogs: boolean) => boolean | void): Promise<void> {
  const Long = getLongCtor()
  const seen = new Set<string>()
  const referenced = new Set<string>()
  let offsetDate = 0
  let offsetId = 0
  let offsetPeer: any = { _: "inputPeerEmpty" }
  for (let page = 0; page < DIALOG_PAGES; page++) {
    const res = await client.call({
      _: "messages.getDialogs",
      offsetDate,
      offsetId,
      offsetPeer,
      limit: DIALOG_PAGE,
      hash: new Long(0, 0, false),
    })
    const chats = new Map<string, any>()
    for (const c of res?.chats ?? []) chats.set((c._ === "chat" || c._ === "chatForbidden" ? "chat:" : "channel:") + c.id, c)
    const users = new Map<string, any>()
    for (const u of res?.users ?? []) users.set("user:" + u.id, u)
    const dialogs = (res?.dialogs ?? []).filter((d: any) => d._ === "dialog")
    for (const d of dialogs) {
      const key = peerKey(d.peer)
      if (seen.has(key)) continue
      seen.add(key)
      const chat = chats.get(key)
      if (chat && visit(chat, true) === true) return
    }
    for (const [key, chat] of chats) {
      if (seen.has(key) || referenced.has(key)) continue
      referenced.add(key)
      if (visit(chat, false) === true) return
    }
    if (res?._ !== "messages.dialogsSlice" || dialogs.length < DIALOG_PAGE) return
    const last = dialogs[dialogs.length - 1]
    const lastMsg = (res.messages ?? []).find((m: any) => m.id === last.topMessage && peerKey(m.peerId) === peerKey(last.peer))
    const nextPeer = inputPeerFor(last.peer, chats, users)
    if (!lastMsg || !nextPeer) return
    offsetDate = lastMsg.date
    offsetId = last.topMessage
    offsetPeer = nextPeer
  }
}
