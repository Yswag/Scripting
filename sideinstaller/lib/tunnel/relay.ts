import { toHex, type Bytes } from "../util"
import { startPythonHost, type RelayEndpoint } from "../pyhost"
import { PlainPipe, SocketReader, connectSocket } from "./pipe"

const REACH_TIMEOUT_MS = 8000
const POLL_MS = 100
const READY = 0x01

export class RelayUnavailableError extends Error {}

export interface OpenSslRelay {
  pipe: PlainPipe
  lending: number | null
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>(resolve => { setTimeout(() => resolve(), ms) })
}

export function relayAvailable(): boolean {
  return typeof (globalThis as any).Python?.run === "function"
}

export async function startOpenSslRelay(host: string, port: number, psk: Bytes): Promise<OpenSslRelay> {
  if (!relayAvailable()) throw new RelayUnavailableError("relay: this run has no Python")

  let endpoint: RelayEndpoint
  try {
    endpoint = await (await startPythonHost()).relay({ host, port, psk: toHex(psk), checksum: true })
  } catch (error) {
    throw new RelayUnavailableError(`relay: ${error instanceof Error ? error.message : String(error)}`)
  }

  let socket: any = null
  const started = Date.now()
  while (socket === null && Date.now() - started < REACH_TIMEOUT_MS) {
    try {
      socket = await connectSocket("127.0.0.1", endpoint.port, 1000)
    } catch {
      await sleep(POLL_MS)
    }
  }
  if (socket === null) throw new RelayUnavailableError("relay: the host never opened its local port")

  const reader = new SocketReader(socket)
  try {
    const first = await reader.exact(1)
    if (first[0] !== READY) throw new Error(`relay: unexpected first byte 0x${first[0].toString(16)}`)
    return { pipe: new PlainPipe(socket, reader, endpoint.checksumOffload), lending: endpoint.lending ? endpoint.port : null }
  } catch (error) {
    try { socket.destroy() } catch { }
    throw new Error(`relay: ${error instanceof Error ? error.message : String(error)}`)
  }
}
