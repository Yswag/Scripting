import { concat, fromUtf8, u16be, utf8, type Bytes } from "../util"
import type { TunnelPipe } from "./pipe"

export const CDTUNNEL_MTU = 16000

const MAGIC = "CDTunnel"
const HEADER_LENGTH = MAGIC.length + 2

export interface TunnelInfo {
  clientAddress: string
  serverAddress: string
  mtu: number
  rsdPort: number
}

export function cdTunnelRequest(mtu: number = CDTUNNEL_MTU): Bytes {
  const body = utf8(JSON.stringify({ type: "clientHandshakeRequest", mtu }))
  return concat(utf8(MAGIC), u16be(body.length), body)
}

export function parseCdTunnelReply(reply: Bytes): { info: TunnelInfo, consumed: number } | null {
  if (reply.length < HEADER_LENGTH) return null
  if (fromUtf8(reply.subarray(0, MAGIC.length)) !== MAGIC) throw new Error("cdtunnel: the reply does not start with CDTunnel")
  const length = (reply[MAGIC.length] << 8) | reply[MAGIC.length + 1]
  if (reply.length < HEADER_LENGTH + length) return null
  const json = JSON.parse(fromUtf8(reply.subarray(HEADER_LENGTH, HEADER_LENGTH + length)))
  const clientAddress = json?.clientParameters?.address
  const serverAddress = json?.serverAddress
  const rsdPort = Number(json?.serverRSDPort)
  if (typeof clientAddress !== "string" || typeof serverAddress !== "string" || !(rsdPort > 0)) {
    throw new Error(`cdtunnel: the reply is missing an address or the RSD port: ${JSON.stringify(json)}`)
  }
  return {
    info: { clientAddress, serverAddress, rsdPort, mtu: Number(json.clientParameters.mtu ?? 1500) },
    consumed: HEADER_LENGTH + length,
  }
}

export async function cdTunnelHandshake(pipe: TunnelPipe): Promise<{ info: TunnelInfo, leftover: Bytes }> {
  pipe.send(cdTunnelRequest())
  let reply: Bytes = new Uint8Array(0)
  for (;;) {
    reply = concat(reply, await pipe.receive())
    const parsed = parseCdTunnelReply(reply)
    if (parsed !== null) return { info: parsed.info, leftover: reply.slice(parsed.consumed) }
  }
}
