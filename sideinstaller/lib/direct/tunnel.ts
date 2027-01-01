import { startPythonHost, type DirectFields } from "../pyhost"
import { connectSocket, PlainPipe, relayLender, SocketReader, TunnelTcp, type AfcSession, type ConnectionLender, type TcpConnection, type TcpStats, type TunnelInfo } from "../tunnel"
import { toBase64 } from "../util"
import type { LockdownRecord } from "../lockdown-state"

export interface DirectTunnel {
  readonly info: TunnelInfo
  readonly lender: ConnectionLender | null
  openAfc(): Promise<AfcSession>
  connect(port: number): Promise<TcpConnection>
  stats(): TcpStats
  close(): void
}

function fieldsOf(record: LockdownRecord): DirectFields {
  return {
    hostId: record.hostId,
    systemBuid: record.systemBuid,
    hostCertificate: toBase64(record.hostCertificate),
    hostPrivateKey: toBase64(record.hostPrivateKey),
    deviceCertificate: toBase64(record.deviceCertificate),
  }
}

function within<T>(ms: number, label: string, work: Promise<T>): Promise<T> {
  let handle: number | null = null
  const timeout = new Promise<never>((_, reject) => {
    handle = setTimeout(() => reject(new Error(`direct: ${label} timed out after ${ms / 1000}s`)), ms)
  })
  return Promise.race([work, timeout]).finally(() => {
    if (handle !== null) clearTimeout(handle)
  })
}

export async function openDirectTunnel(record: LockdownRecord, timeoutMs = 20_000): Promise<DirectTunnel> {
  const host = await startPythonHost()
  const endpoint = await host.direct(fieldsOf(record))
  const socket = await connectSocket("127.0.0.1", endpoint.port, 5000)
  const pipe = new PlainPipe(socket, new SocketReader(socket), false)
  const info: TunnelInfo = {
    clientAddress: endpoint.clientAddress,
    serverAddress: endpoint.serverAddress,
    mtu: endpoint.mtu,
    rsdPort: endpoint.rsdPort,
  }
  const stack = new TunnelTcp(pipe, info.clientAddress, info.serverAddress, { mtu: info.mtu })
  return {
    info,
    lender: endpoint.lending ? relayLender(endpoint.port) : null,
    async openAfc() {
      const { relay, session } = await host.directAfc(endpoint.port)
      return {
        operation: operation => host.lendOperation(relay, session, operation),
        progress: () => host.lendProgress(relay, session),
        end: async () => (await host.lendEnd(relay, session)).packet,
      }
    },
    connect: port => within(timeoutMs, `opening port ${port}`, stack.connect(port)),
    stats: () => stack.stats(),
    close: () => stack.destroy(),
  }
}
