// The device link's settings: which VPN provides the reflection, and the device's address.
export {
  DEFAULT_DEVICE_HOST, builtInReflectionAvailable, effectiveConnection, isValidHost,
  loadConnectionSettings, normalizeHost, saveConnectionSettings, setDeviceHost,
  type ConnectionSettings, type PairingMode, type TunnelSource,
} from "./settings"
