// The device link's settings: which VPN provides the reflection, and the device's address.
export {
  DEFAULT_DEVICE_HOST, REFLECTOR_SERVER_ADDRESS, builtInReflectionAvailable, effectiveConnection,
  loadConnectionSettings, normalizeHost, saveConnectionSettings,
  type ConnectionSettings, type PairingMode, type TunnelSource,
} from "./settings"
