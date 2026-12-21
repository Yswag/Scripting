import { getLongCtor } from "./mtcute"

export function randomLong(): any {
  const Long = getLongCtor()
  const hi = (Math.random() * 0x100000000) | 0
  const lo = (Math.random() * 0x100000000) | 0
  return new Long(lo, hi, false)
}

export function newMessageIds(res: any): number[] {
  const ids: number[] = []
  for (const upd of res?.updates ?? []) {
    if (
      upd._ === "updateNewMessage" ||
      upd._ === "updateNewChannelMessage" ||
      upd._ === "updateNewScheduledMessage"
    ) {
      if (typeof upd.message?.id === "number") ids.push(upd.message.id)
    }
  }
  if (res?._ === "updateShortSentMessage" && typeof res.id === "number") ids.push(res.id)
  return ids
}
