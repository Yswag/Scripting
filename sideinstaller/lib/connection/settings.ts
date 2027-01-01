export type TunnelSource = "builtIn" | "proxyApp"

export type PairingMode = "rp" | "lockdown"

export interface ConnectionSettings {
  pairing?: PairingMode
  source: TunnelSource
  host: string
}

const KEY = "connection.v1"

export const DEFAULT_DEVICE_HOST = "10.7.0.1"

export function isValidHost(text: string): boolean {
  const host = text.trim()
  const parts = host.split(".")
  return parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

export function normalizeHost(text: string): string {
  const host = text.trim()
  return isValidHost(host) ? host : DEFAULT_DEVICE_HOST
}

function storedRecord(): Record<string, unknown> {
  const raw = Storage.get<unknown>(KEY)
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {}
}

export function loadConnectionSettings(): ConnectionSettings {
  const stored = Storage.get<Partial<ConnectionSettings>>(KEY)
  return {
    pairing: stored?.pairing === "lockdown" ? "lockdown" : "rp",
    source: stored?.source === "proxyApp" ? "proxyApp" : "builtIn",
    host: normalizeHost(stored?.host ?? DEFAULT_DEVICE_HOST),
  }
}

export function builtInReflectionAvailable(): boolean {
  return typeof (globalThis as any).VPN?.localDevVPN?.getState === "function"
}

export function effectiveConnection(
  settings: ConnectionSettings = loadConnectionSettings(),
  builtInAvailable: boolean = builtInReflectionAvailable(),
): ConnectionSettings {
  const pairing = settings.pairing === "lockdown" ? "lockdown" : "rp"
  return settings.source === "builtIn" && !builtInAvailable
    ? { pairing, source: "proxyApp", host: settings.host }
    : settings
}

export function setDeviceHost(text: string): boolean {
  const host = text.trim()
  if (!isValidHost(host)) return false
  Storage.set(KEY, { ...storedRecord(), host })
  return true
}

export function saveConnectionSettings(settings: ConnectionSettings): void {
  const pairing = settings.pairing ?? loadConnectionSettings().pairing ?? "rp"
  Storage.set(KEY, {
    ...storedRecord(),
    pairing: pairing === "lockdown" ? "lockdown" : "rp",
    source: settings.source === "proxyApp" ? "proxyApp" : "builtIn",
    host: normalizeHost(settings.host),
  })
}
