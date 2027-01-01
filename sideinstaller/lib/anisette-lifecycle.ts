import type { AdiMachine } from "./apple"

interface Running {
  url: string
  api: HttpServer
}

let running: Running | null = null

interface PendingProvisioning {
  identifierHex: string
  machine: AdiMachine
}

export const pendingProvisioning: Map<unknown, PendingProvisioning> = new Map()

export function registerLocalAnisette(api: HttpServer, url: string): string {
  running = { api, url }
  return url
}

export function isLocalAnisette(address: string): boolean {
  return address.trim().replace(/\/+$/, "").startsWith("http://127.0.0.1:")
}

export function localAnisetteIsRunning(): boolean {
  return running !== null
}

export function localAnisetteUrl(): string {
  if (running === null) throw new Error("the local anisette server is not running")
  return running.url
}

export function stopLocalAnisette(): void {
  const current: Running | null = running
  if (current === null) return
  running = null
  pendingProvisioning.clear()
  try { current.api.stop() } catch { /* already down */ }
}
