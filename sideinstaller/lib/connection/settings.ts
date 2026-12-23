// The device link's settings: which VPN provides the reflection, and where the device answers.
//
// The address is only written down because a proxy tool's reflection cannot be read the way
// Scripting's own can: `localDevVPN` reports its own alias, and a proxy tool's is not ours to ask
// for. 10.7.0.1 is the convention the other sideloading tools address the device at.

export type TunnelSource = "builtIn" | "proxyApp"

export type PairingMode = "rp" | "lockdown"

export interface ConnectionSettings {
  /** rp: RPPairing through a reflection. lockdown: a classic lockdown record, straight to 62078. */
  pairing?: PairingMode
  /** builtIn: Scripting's own VPN reflects. proxyApp: a proxy tool (Surge, Loon) reflects. */
  source: TunnelSource
  /** The device's address under the reflection, used when the proxy tool provides it. */
  host: string
  /** This app runs its own WireGuard reflector; the address below is what the VPN client dials. */
  reflector?: boolean
}

const KEY = "connection.v1"

export const DEFAULT_DEVICE_HOST = "10.7.0.1"

/** The address this app's own WireGuard reflector answers at, told apart from a tool's. */
export const REFLECTOR_SERVER_ADDRESS = "10.8.0.1"

/** Trims, and falls back unless it is a dotted-quad IPv4 — a stray space must not break the link. */
export function normalizeHost(text: string): string {
  const host = text.trim()
  const parts = host.split(".")
  const valid = parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  return valid ? host : DEFAULT_DEVICE_HOST
}

export function loadConnectionSettings(): ConnectionSettings {
  const stored = Storage.get<Partial<ConnectionSettings>>(KEY)
  return {
    pairing: stored?.pairing === "lockdown" ? "lockdown" : "rp",
    source: stored?.source === "proxyApp" ? "proxyApp" : "builtIn",
    host: normalizeHost(stored?.host ?? DEFAULT_DEVICE_HOST),
    reflector: stored?.reflector === true,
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
  if (settings.reflector === true) return { pairing, source: "proxyApp", host: REFLECTOR_SERVER_ADDRESS, reflector: true }
  return settings.source === "builtIn" && !builtInAvailable
    ? { pairing, source: "proxyApp", host: settings.host, reflector: false }
    : settings
}

export function saveConnectionSettings(settings: ConnectionSettings): void {
  const pairing = settings.pairing ?? loadConnectionSettings().pairing ?? "rp"
  Storage.set(KEY, {
    pairing: pairing === "lockdown" ? "lockdown" : "rp",
    source: settings.source === "proxyApp" ? "proxyApp" : "builtIn",
    host: normalizeHost(settings.host),
    reflector: settings.reflector === true,
  })
}
