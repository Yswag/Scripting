import { probeHandshake, SocketPeer, type ManualHandshake } from "../rpp"
import { asDict, fromBase64, parsePlist, str, type PlistDict } from "../util"
import type { TvServiceKind } from "./discovery"

export const TV_TUNNEL_PORT = 49152

export interface TvProbePeer {
  name: string | null
  model: string | null
  udid: string | null
  identifier: string | null
  productType: string | null
  productVersion: string | null
  deviceName: string | null
  buildVersion: string | null
}

export interface TvPortProbe {
  port: number
  kind: TvServiceKind | "other"
  wireProtocolVersion: number
  minimumSupportedWireProtocolVersion: number
  deviceOptions: Record<string, unknown>
  peer: TvProbePeer | null
}

function within<T>(ms: number, label: string, work: Promise<T>): Promise<T> {
  let handle: number | null = null
  const timeout = new Promise<never>((_, reject) => {
    handle = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms)
  })
  return Promise.race([work, timeout]).finally(() => {
    if (handle !== null) clearTimeout(handle)
  })
}

function connectTcp(host: string, port: number, timeoutMs: number): Promise<any> {
  const net: any = require("node:net")
  const socket = net.createConnection({ host, port, noDelay: true })
  let handle: number | null = null
  return new Promise<any>((resolve, reject) => {
    handle = setTimeout(() => {
      try { socket.destroy() } catch { }
      reject(new Error(`connect ${host}:${port} timed out after ${timeoutMs / 1000}s`))
    }, timeoutMs)
    socket.once("connect", () => resolve(socket))
    socket.once("error", (error: Error) => reject(new Error(`connect ${host}:${port}: ${error.message}`)))
  }).finally(() => {
    if (handle !== null) clearTimeout(handle)
  })
}

export function deviceInfoFromKvs(kvsData: string): PlistDict | null {
  try {
    const root = asDict(parsePlist(fromBase64(kvsData)))
    const info = root.NULL
    if (info !== null && typeof info === "object" && !Array.isArray(info) && !(info instanceof Uint8Array)) {
      return info as PlistDict
    }
    return root
  } catch {
    return null
  }
}

function peerFromHandshake(handshake: ManualHandshake): TvProbePeer | null {
  const peer = handshake.peer
  if (peer === null) return null
  const info = peer.kvsData === null ? null : deviceInfoFromKvs(peer.kvsData)
  const read = (key: string): string | null => (info === null ? null : str(info, key) ?? null)
  return {
    name: peer.name,
    model: peer.model,
    udid: peer.udid,
    identifier: peer.identifier,
    productType: read("ProductType"),
    productVersion: read("ProductVersion"),
    deviceName: read("DeviceName"),
    buildVersion: read("BuildVersion"),
  }
}

export type TvPortAnswer =
  | { kind: "answered", probe: TvPortProbe }
  | { kind: "refused" }
  | { kind: "silent" }

export async function probeTvPort(address: string, port: number, timeoutMs = 2000): Promise<TvPortProbe | null> {
  const answer = await askTvPort(address, port, timeoutMs)
  return answer.kind === "answered" ? answer.probe : null
}

export async function askTvPort(address: string, port: number, timeoutMs = 2000): Promise<TvPortAnswer> {
  let socket: any
  try {
    socket = await connectTcp(address, port, timeoutMs)
  } catch {
    return { kind: "silent" }
  }
  try {
    const handshake = await within(timeoutMs, "the handshake", probeHandshake(new SocketPeer(socket)))
    const options = handshake.deviceOptions
    const kind: TvServiceKind | "other" = options.allowsPairSetup === true
      ? "manual"
      : options.allowsIncomingTunnelConnections === true ? "tunnel" : "other"
    return {
      kind: "answered",
      probe: {
        port,
        kind,
        wireProtocolVersion: handshake.wireProtocolVersion,
        minimumSupportedWireProtocolVersion: handshake.minimumSupportedWireProtocolVersion,
        deviceOptions: options,
        peer: peerFromHandshake(handshake),
      },
    }
  } catch {
    return { kind: "refused" }
  } finally {
    try { socket.destroy() } catch { }
  }
}
