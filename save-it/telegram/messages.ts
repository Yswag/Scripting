import { TelegramError } from "./errors"
import type { MessageTarget } from "./target"

export interface SizeChoice {
  type: string
  size: number
}

const ALBUM_SPAN = 9

export async function fetchMessages(client: any, peer: any, ids: number[]): Promise<any[]> {
  const res = await client.call({
    _: "channels.getMessages",
    channel: { _: "inputChannel", channelId: peer.channelId, accessHash: peer.accessHash },
    id: ids.map((i) => ({ _: "inputMessageID", id: i })),
  })
  return (res?.messages ?? []).filter((m: any) => m._ === "message")
}

export async function collectPost(client: any, target: MessageTarget): Promise<any[]> {
  const { peer, messageId } = target
  const [first] = await fetchMessages(client, peer, [messageId])
  if (!first) throw new TelegramError("messageNotFound")
  if (!first.groupedId || target.single) return [first]
  const group = String(first.groupedId)
  const ids: number[] = []
  for (let i = messageId - ALBUM_SPAN; i <= messageId + ALBUM_SPAN; i++) if (i > 0) ids.push(i)
  const all = await fetchMessages(client, peer, ids)
  return all.filter((m) => m.groupedId && String(m.groupedId) === group).sort((a, b) => a.id - b.id)
}

interface MeasuredSize extends SizeChoice {
  edge: number
}

function measuredSizes(sizes: any[]): MeasuredSize[] {
  const out: MeasuredSize[] = []
  for (const s of sizes ?? []) {
    if (s._ === "photoSize") out.push({ type: s.type, size: s.size, edge: Math.max(s.w, s.h) })
    else if (s._ === "photoSizeProgressive") out.push({ type: s.type, size: s.sizes[s.sizes.length - 1] ?? 0, edge: Math.max(s.w, s.h) })
  }
  return out.sort((a, b) => a.edge - b.edge)
}

export function largestSize(sizes: any[]): SizeChoice | null {
  const all = measuredSizes(sizes)
  const best = all[all.length - 1]
  return best ? { type: best.type, size: best.size } : null
}

export function sizeCovering(sizes: any[], edge: number): SizeChoice | null {
  const all = measuredSizes(sizes)
  const best = all.find((s) => s.edge >= edge) ?? all[all.length - 1]
  return best ? { type: best.type, size: best.size } : null
}
