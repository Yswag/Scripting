// Reaching the device: the RSD tunnel, and one connection per service.
//
// Getting there takes three steps: pair-verify against remoted on 49152, `createListener` for a port
// the device opens for us, then the tunnel. The tunnel is Scripting's `openRSDTunnel` when the build
// still has it, and this app's own (`lib/tunnel`) when it does not.
//
// The RSD control connection goes on top: a fixed HTTP/2 handshake whose reply carries the service
// table, and every service after that is another `connect({ port })` to a port from that table.
import type { LockdownRecord } from "../direct"
import { openDirectTunnel } from "../direct"
import { PairStore, PairVerifyClient, SocketPeer, StreamChannel, type PairingFile } from "../rpp"
import { openTunnel, type AfcSession, type ConnectionLender, type TcpStats, type TunnelEngine } from "../tunnel"
import { randomBytes, type Bytes } from "../util"
import { RsdClient, requireService, type RsdHandshake } from "./rsd"
import { TunnelStream, type ByteStream, type TunnelConnection } from "./stream"

/** remoted's remote-pairing port, which the reflection carries. */
export const REMOTED_PORT = 49152

/** What `VPN.localDevVPN.openRSDTunnel(...)` hands back, as far as this needs it. */
export interface RsdTunnel {
  getState(): Promise<{ state?: string, serverAddress?: string, rsdPort?: number }>
  connect(options: { port: number }): Promise<TunnelConnection> | TunnelConnection
  close(): Promise<void>
}

export interface NativeServiceSession {
  connection: { openAFC(): Promise<any> }
  close(): Promise<void>
}

export interface NativeRsdSession {
  openService(options: { port: number, serviceName: string, label: string }): Promise<NativeServiceSession>
  close(): Promise<void>
}

export type DeviceTransport = "native" | TunnelEngine | "direct"

export function nativeTunnelAvailable(): boolean {
  return nativeOpenTunnel() !== null
}

/** Prefer the newest DeviceServices API when available; VPN.localDevVPN is only the legacy alias. */
function nativeOpenTunnel(): ((options: { host: string, port: number, preSharedKey: Bytes, timeout?: number }) => Promise<RsdTunnel>) | null {
  const ds: any = (globalThis as any).DeviceServices
  if (typeof ds?.openRSDTunnel === "function") return ds.openRSDTunnel.bind(ds)
  const vpn: any = (globalThis as any).VPN
  if (typeof vpn?.localDevVPN?.openRSDTunnel === "function") return vpn.localDevVPN.openRSDTunnel.bind(vpn.localDevVPN)
  return null
}

function nativeCancelOpening(): (() => Promise<void>) | null {
  const ds: any = (globalThis as any).DeviceServices
  if (typeof ds?.cancelRSDTunnelOpening === "function") return ds.cancelRSDTunnelOpening.bind(ds)
  const vpn: any = (globalThis as any).VPN
  if (typeof vpn?.localDevVPN?.cancelRSDTunnelOpening === "function") return vpn.localDevVPN.cancelRSDTunnelOpening.bind(vpn.localDevVPN)
  return null
}

function nativeSessionAvailable(): boolean {
  return typeof (globalThis as any).DeviceServices?.openRSDSession === "function"
}

/**
 * One connection on the tunnel, with the call it was for named in any failure.
 *
 * The native layer's errors describe the session, not the service being dialled — "RSD requires a
 * valid numeric reflection address, port, 32-byte pairing key and valid tunnel options" came out of
 * a service connection, and reads as if the tunnel itself were misconfigured. The service name and
 * its port are the two facts that tell the difference.
 */
async function connectOn(tunnel: RsdTunnel, port: number, label: string): Promise<TunnelConnection> {
  try {
    return await tunnel.connect({ port })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`opening ${label} (port ${port}): ${message}`)
  }
}

export interface OpenDeviceOptions {
  /** The reflected IPv4 alias, which is where remoted and the tunnel are reached. */
  address?: string
  /**
   * The record to verify with, when the caller holds one of its own — an imported file, a probe.
   * Defaults to the one this app saved, which is the only record the device is expected to know.
   */
  credentials?: { file: PairingFile, signingKey: CryptoKey }
  /** How long any single step may take. */
  stepTimeoutMs?: number
  /** Progress, in the caller's words. */
  onStep?: (message: string) => void
  /** A classic lockdown record: reaches the device through CoreDeviceProxy instead of RPPairing. */
  direct?: LockdownRecord
}

export interface DeviceLink {
  /** The service table the device answered with. */
  handshake: RsdHandshake
  transport: DeviceTransport
  /** A fresh connection to one service, by the name the table uses (`SERVICES.*`). */
  open: (serviceName: string) => Promise<ByteStream>
  /** What this app's own TCP stack has done; absent when a native tunnel is in use. */
  tunnelStats?: () => TcpStats
  /** Hands a service connection to the relay, when the relay can carry one itself. */
  lender?: ConnectionLender
  openAfcSession?: () => Promise<AfcSession>
  hasNativeSession: boolean
  nativeSession: () => Promise<NativeRsdSession>
  /** Closes the tunnel. The caller's other connections die with it. */
  close: () => Promise<void>
}

async function nativeTunnel(address: string, port: number, preSharedKey: Bytes, timeoutMs: number): Promise<RsdTunnel> {
  const open = nativeOpenTunnel()
  if (open === null) throw new Error("this build has no RSD tunnel API")
  // Ensure exactly a standalone 32-byte Uint8Array; some WebCrypto results are views.
  const psk = new Uint8Array(preSharedKey)
  if (psk.length !== 32) throw new Error(`RSD tunnel needs a 32-byte pairing key, got ${psk.length}`)
  try {
    return await within(timeoutMs * 2, "opening the RSD tunnel",
      open({ host: address, port, preSharedKey: psk, timeout: timeoutMs }))
  } catch (error) {
    try { await nativeCancelOpening()?.() } catch { /* best-effort */ }
    const failure: any = error
    const details = [
      `host=${address}`,
      `port=${port}`,
      `psk=${psk.length}B`,
      failure?.code ? `code=${failure.code}` : "",
      failure?.stage ? `stage=${failure.stage}` : "",
      failure?.nativeCode !== undefined ? `native=${failure.nativeCode}` : "",
    ].filter(Boolean).join(" ")
    throw new Error(`${failure?.message ?? String(error)} (${details})`)
  }
}

async function ownTunnel(
  address: string, port: number, preSharedKey: Bytes, timeoutMs: number, say: (message: string) => void,
): Promise<{ tunnel: RsdTunnel, engine: TunnelEngine, stats: () => TcpStats, lender: ConnectionLender | null }> {
  const tunnel = await openTunnel({ host: address, listenerPort: port, preSharedKey, timeoutMs, onStep: say })
  return {
    engine: tunnel.engine,
    stats: () => tunnel.stats(),
    lender: tunnel.lender,
    tunnel: {
      getState: async () => ({ serverAddress: tunnel.info.serverAddress, rsdPort: tunnel.info.rsdPort }),
      connect: options => tunnel.connect(options.port),
      close: async () => tunnel.close(),
    },
  }
}

/**
 * Opens the tunnel to the paired device and does the RSD handshake.
 *
 * The pairing file has to be the one `pairStep` saved: pair-verify authenticates the host by the
 * key inside it, and the device by the IRK it kept.
 */
export async function openDeviceLink(options: OpenDeviceOptions): Promise<DeviceLink> {
  const timeoutMs = options.stepTimeoutMs ?? 20_000
  const say = options.onStep ?? (() => {})
  let socket: any = null
  let tunnel: RsdTunnel
  let transport: DeviceTransport
  let tunnelStats: (() => TcpStats) | undefined
  let lender: ConnectionLender | null = null

  if (options.direct !== undefined) {
    say("connecting to lockdownd directly")
    let own: Awaited<ReturnType<typeof openDirectTunnel>>
    try {
      own = await openDirectTunnel(options.direct, timeoutMs)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`direct lockdown: ${message}`)
    }
    tunnel = {
      getState: async () => ({ serverAddress: own.info.serverAddress, rsdPort: own.info.rsdPort }),
      connect: connectOptions => own.connect(connectOptions.port),
      close: async () => own.close(),
    }
    transport = "direct"
    tunnelStats = () => own.stats()
    say(`tunnel up (direct) — RSD on port ${own.info.rsdPort} at ${own.info.serverAddress}`)
    let handshake: RsdHandshake
    try {
      const control = new TunnelStream(await connectOn(tunnel, own.info.rsdPort, "the RSD control connection"))
      handshake = await within(timeoutMs, "the RSD handshake", RsdClient.connect(control, randomBytes(16) as Bytes))
      say(`the device advertised ${handshake.services.size} services`)
    } catch (error) {
      try { await tunnel.close() } catch { }
      throw error
    }
    return {
      handshake,
      transport,
      tunnelStats,
      ...(own.lender === null ? {} : { lender: own.lender }),
      openAfcSession: () => own.openAfc(),
      hasNativeSession: false,
      nativeSession: () => Promise.reject(new Error("this build of Scripting has no native device session")),
      open: async serviceName => {
        const service = requireService(handshake, serviceName)
        return new TunnelStream(await connectOn(tunnel, service.port, serviceName))
      },
      close: async () => {
        try { await tunnel.close() } catch { }
      },
    }
  }

  const store = new PairStore()
  const address = options.address ?? ""
  if (address.length === 0) throw new Error("the reflected device address is required")

  const file = options.credentials?.file ?? store.load()
  if (file === null) throw new Error("this device is not paired: there is no pairing file to verify with")
  const signingKey = options.credentials?.signingKey ?? await store.signingKey(await store.identity())

  say("connecting to remoted")
  try {
    socket = await redial(timeoutMs, REDIAL_ATTEMPT_MS, attemptMs => dialRemoted(address, attemptMs))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`remoted at ${address}:${REMOTED_PORT} could not be reached: ${message}`)
  }

  try {
    const peer = new SocketPeer(socket)
    const verified = await within(timeoutMs, "pair-verify",
      new PairVerifyClient({ file, signingKey }, peer).run())
    say("pair-verified")

    const channel = await StreamChannel.connect(verified.preSharedKey, peer)
    const listenerPort = await within(timeoutMs, "createListener",
      channel.createListener(verified.preSharedKey))
    say(`the device opened a tunnel listener on ${listenerPort}`)

    if (nativeTunnelAvailable()) {
      try {
        tunnel = await nativeTunnel(address, listenerPort, verified.preSharedKey, timeoutMs)
        transport = "native"
      } catch (nativeError) {
        // A rejected native tunnel (unsupported options, stale native state) must not fail an install
        // when this script already carries a complete CDTunnel stack. Fall back to it once.
        say(`native RSD tunnel failed: ${nativeError instanceof Error ? nativeError.message : String(nativeError)}; retrying with built-in CDTunnel`)
        const own = await ownTunnel(address, listenerPort, verified.preSharedKey, timeoutMs, say)
        tunnel = own.tunnel
        transport = own.engine
        tunnelStats = own.stats
        lender = own.lender
      }
    } else {
      const own = await ownTunnel(address, listenerPort, verified.preSharedKey, timeoutMs, say)
      tunnel = own.tunnel
      transport = own.engine
      tunnelStats = own.stats
      lender = own.lender
    }
  } catch (error) {
    try { socket.destroy() } catch { }
    throw error
  }

  let handshake: RsdHandshake
  try {
    const state = await tunnel.getState()
    if (typeof state.rsdPort !== "number") {
      throw new Error(`the tunnel reported no RSD port: ${JSON.stringify(state)}`)
    }
    say(`tunnel up (${transport}) — RSD on port ${state.rsdPort} at ${state.serverAddress ?? address}`)

    const control = new TunnelStream(await connectOn(tunnel, state.rsdPort, "the RSD control connection"))
    handshake = await within(timeoutMs, "the RSD handshake", RsdClient.connect(control, randomBytes(16) as Bytes))
    say(`the device advertised ${handshake.services.size} services`)
  } catch (error) {
    try { await tunnel.close() } catch { }
    try { socket.destroy() } catch { }
    throw error
  }

  if (transport === "native") {
    try { socket.destroy() } catch { }
  }

  const hasNativeSession = transport === "native" && nativeSessionAvailable()
  let native: Promise<NativeRsdSession> | null = null

  return {
    handshake,
    transport,
    ...(tunnelStats === undefined ? {} : { tunnelStats }),
    ...(lender === null ? {} : { lender }),
    open: async serviceName => {
      const service = requireService(handshake, serviceName)
      return new TunnelStream(await connectOn(tunnel, service.port, serviceName))
    },
    hasNativeSession,
    nativeSession: () => {
      if (!hasNativeSession) {
        return Promise.reject(new Error("this build of Scripting has no native device session"))
      }
      if (native === null) {
        const opening: Promise<NativeRsdSession> = (globalThis as any).DeviceServices.openRSDSession(tunnel)
        opening.catch(() => { native = null })
        native = opening
      }
      return native
    },
    close: async () => {
      if (native !== null) {
        try { await (await native).close() } catch { }
      }
      try { await tunnel.close() } catch { /* the tunnel may be gone already */ }
      try { socket.destroy() } catch { }
    },
  }
}

const REDIAL_ATTEMPT_MS = 6_000

export class DialTimeout extends Error {}

function dialRemoted(address: string, ms: number): Promise<any> {
  const net = require("node:net")
  const socket = net.createConnection({ host: address, port: REMOTED_PORT, noDelay: true })
  let handle: number | null = null
  return new Promise<any>((resolve, reject) => {
    handle = setTimeout(() => {
      socket.destroy()
      reject(new DialTimeout(`timed out after ${ms / 1000}s`))
    }, ms)
    socket.once("connect", () => resolve(socket))
    socket.once("error", reject)
  }).finally(() => {
    if (handle !== null) clearTimeout(handle)
  })
}

export async function redial<T>(totalMs: number, attemptMs: number, attempt: (ms: number) => Promise<T>): Promise<T> {
  const deadline = Date.now() + totalMs
  for (;;) {
    try {
      return await attempt(Math.max(1, Math.min(attemptMs, deadline - Date.now())))
    } catch (error) {
      if (!(error instanceof DialTimeout) || Date.now() >= deadline) throw error
    }
  }
}

/**
 * A step cannot be allowed to hang: `setTimeout` inside a socket callback is refused by the
 * runtime, so the timer is armed here, before anything async starts, and cancelled after.
 */
function within<T>(ms: number, label: string, work: Promise<T>): Promise<T> {
  let handle: number | null = null
  const timeout = new Promise<never>((_, reject) => {
    handle = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms)
  })
  return Promise.race([work, timeout]).finally(() => {
    if (handle !== null) clearTimeout(handle)
  })
}
