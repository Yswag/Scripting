import { resolveMessageTarget } from "./target"
import { collectPost } from "./messages"
import { randomLong, newMessageIds } from "./ids"
import { destinationPeer, destinationTopic, type Destination } from "./destination"

export interface ForwardOutcome {
  kind: string
  messageId: number
  savedIds: number[]
}

export async function forwardLink(client: any, linkInput: string, dest: Destination | null): Promise<ForwardOutcome> {
  const target = await resolveMessageTarget(client, linkInput)
  const messages = await collectPost(client, target)
  const res = await client.call({
    _: "messages.forwardMessages",
    toPeer: destinationPeer(dest),
    topMsgId: destinationTopic(dest),
    fromPeer: target.peer,
    id: messages.map((m) => m.id),
    randomId: messages.map(() => randomLong()),
  })
  return { kind: target.kind, messageId: target.messageId, savedIds: newMessageIds(res) }
}
