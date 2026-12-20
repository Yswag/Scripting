import { startPythonHost, type PythonHost } from "../pyhost"
import { REFLECTOR_SERVER_ADDRESS } from "../connection"

export { REFLECTOR_SERVER_ADDRESS }

export const REFLECTOR_CLIENT_ADDRESS = "10.8.0.2"
export const REFLECTOR_PORT = 51821

const SERVER_KEY = "reflector.server.v1"
const CLIENT_KEY = "reflector.client.v1"

export interface ReflectorKeys {
  privateKey: string
  publicKey: string
}

export interface Reflector {
  port: number
  serverPublicKey: string
  clientAddress: string
  serverAddress: string
  config: string
}

let current: Reflector | null = null
let startedAt = 0

export interface ReflectorStatus {
  handshakes: number
  sinceStartMs: number
}

function storedKey(name: string): ReflectorKeys | null {
  const stored = Storage.get<Partial<ReflectorKeys>>(name)
  if (typeof stored?.privateKey !== "string" || typeof stored?.publicKey !== "string") return null
  if (!/^[0-9a-f]{64}$/.test(stored.privateKey) || !/^[0-9a-f]{64}$/.test(stored.publicKey)) return null
  return { privateKey: stored.privateKey, publicKey: stored.publicKey }
}

async function ensureKeys(host: PythonHost, name: string): Promise<ReflectorKeys> {
  const known = storedKey(name)
  if (known !== null) return known
  const generated = await host.keypair()
  Storage.set(name, generated)
  return generated
}

function base64(hex: string): string {
  return Buffer.from(hex, "hex").toString("base64")
}

export function wireguardConfig(options: {
  clientPrivateKey: string
  serverPublicKey: string
  endpoint: string
}): string {
  return [
    "[Interface]",
    `PrivateKey = ${base64(options.clientPrivateKey)}`,
    `Address = ${REFLECTOR_CLIENT_ADDRESS}/32`,
    "",
    "[Peer]",
    `PublicKey = ${base64(options.serverPublicKey)}`,
    `AllowedIPs = ${REFLECTOR_SERVER_ADDRESS}/32`,
    `Endpoint = ${options.endpoint}`,
    "PersistentKeepalive = 25",
    "",
  ].join("\n")
}

export async function stopReflector(): Promise<void> {
  current = null
  const host = await startPythonHost()
  await host.stopReflector(REFLECTOR_PORT)
}

export async function reflectorStatus(): Promise<ReflectorStatus | null> {
  if (current === null) return null
  const host = await startPythonHost()
  const stats = await host.stats()
  return { handshakes: stats?.handshakes ?? 0, sinceStartMs: Date.now() - startedAt }
}

export async function awaitReflectorClient(timeoutMs: number, intervalMs: number = 500): Promise<boolean> {
  const host = await startPythonHost()
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const stats = await host.stats()
    if ((stats?.handshakes ?? 0) > 0) return true
    if (Date.now() >= deadline) return false
    await new Promise<void>(resolve => { setTimeout(() => resolve(), intervalMs) })
  }
}

export async function startReflector(options: { port?: number, peer?: ReflectorKeys } = {}): Promise<Reflector> {
  if (current !== null && options.port === undefined) return current
  const host = await startPythonHost()
  const server = await ensureKeys(host, SERVER_KEY)
  const client = options.peer ?? await ensureKeys(host, CLIENT_KEY)
  const port = await host.reflector({
    port: options.port ?? REFLECTOR_PORT,
    privateKey: server.privateKey,
    peerPublicKey: client.publicKey,
  })
  const reflector: Reflector = {
    port,
    serverPublicKey: server.publicKey,
    clientAddress: REFLECTOR_CLIENT_ADDRESS,
    serverAddress: REFLECTOR_SERVER_ADDRESS,
    config: wireguardConfig({
      clientPrivateKey: client.privateKey,
      serverPublicKey: server.publicKey,
      endpoint: `127.0.0.1:${port}`,
    }),
  }
  if (options.peer === undefined) {
    current = reflector
    startedAt = Date.now()
  }
  return reflector
}
