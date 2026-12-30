import { PairSetupClient, PairStore, SocketPeer, type HostIdentity, type ManualHandshake } from "../rpp"
import { toBase64 } from "../util"
import type { TvRecord } from "./records"

const HOST_NAME = "Signet"

export interface TvPairingOptions {
  ip: string
  port: number
  manual?: boolean
  hostname?: string
  timeoutMs?: number
  onStep?: (message: string) => void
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

export class TvPairing {
  private constructor(
    private readonly socket: any,
    private readonly client: PairSetupClient,
    private readonly identity: HostIdentity,
    private readonly address: string,
    private readonly manual: boolean,
    readonly handshake: ManualHandshake,
  ) {}

  static async start(options: TvPairingOptions): Promise<TvPairing> {
    const say = options.onStep ?? (() => {})
    const timeoutMs = options.timeoutMs ?? 8000
    const hostname = options.hostname ?? HOST_NAME
    const pairStore = new PairStore()
    const identity = await pairStore.identity()
    const signingKey = await pairStore.signingKey(identity)

    const socket = await connectTcp(options.ip, options.port, timeoutMs)
    try {
      const client = new PairSetupClient({ identity, signingKey, hostname }, new SocketPeer(socket))
      const handshake = await client.handshake()
      say(`handshake wire=${handshake.wireProtocolVersion} allowsPairSetup=${handshake.deviceOptions.allowsPairSetup === true}`)
      await client.start()
      return new TvPairing(socket, client, identity, options.ip, options.manual === true, handshake)
    } catch (error) {
      try { socket.destroy() } catch { }
      throw error
    }
  }

  async finish(pin: string): Promise<TvRecord> {
    try {
      await this.client.submitPin(pin)
      const device = await this.client.complete()
      return {
        udid: device.udid,
        name: device.name,
        model: device.model,
        accountId: device.accountId,
        deviceAltIrk: toBase64(device.altIrk),
        host: {
          identifier: this.identity.identifier,
          publicKey: toBase64(this.identity.publicKey),
          privateKey: toBase64(this.identity.privateKey),
        },
        ip: this.address,
        port: null,
        manual: this.manual,
        pairedAt: new Date().toISOString(),
      }
    } finally {
      this.close()
    }
  }

  close(): void {
    try { this.socket.destroy() } catch { }
  }
}
