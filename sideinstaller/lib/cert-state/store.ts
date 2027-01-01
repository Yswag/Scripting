// Custom signing certificates (`.p12` + `.mobileprovision`) stored locally alongside Apple IDs.
//
// Private keys live in Scripting's Keychain (never plain text on disk); certificates, intermediate
// chains, and `.mobileprovision` files live in `Documents/CustomCerts/<serial>/`; the index and
// active-signer preference live in the Keychain, which writes synchronously.
import type { ParsedPkcs12 } from "../sign"
import { isWildcardProfile, parseProvisioningProfile, profileMatchesCertificate, type ProvisioningProfile } from "../profiles"
import { keychainStore, migrateStorageToKeychain, str, toBase64, type Bytes, type KeyValueStore } from "../util"
import { defaultBaseDir, defaultSecrets, fm, safeSerial, secretKey, writeBytes, type SecretStore } from "./files"

const CERTS_KEY = "customCerts.list"
const ACTIVE_SIGNER_KEY = "signer.active"

const CERT_STATE_PREFIXES = [CERTS_KEY, ACTIVE_SIGNER_KEY]

/** Moves the certificate index and the active signer out of `Storage`. */
export function migrateCustomCertStateToKeychain(): number {
  return migrateStorageToKeychain(CERT_STATE_PREFIXES)
}

export type ActiveSigner =
  | { kind: "appleId", email: string }
  | { kind: "customCert", serial: string }

export interface CustomCertificateRecord {
  /** Certificate serial number (hex), unique identifier. */
  serial: string
  /** Display name (certificate Common Name, falling back to profile name). */
  name: string
  teamId: string
  teamName: string
  /** Profile's application-identifier suffix, e.g. `*` or `com.example.app`. */
  appIdPattern: string
  /** True when the profile covers wildcard App IDs (`TEAM.*` or `TEAM.prefix.*`). */
  wildcard: boolean
  /** Earlier of certificate notAfter and profile expirationDate, ISO string. */
  expiresAt: string | null
  /** Provisioned UDIDs, or null for enterprise / non-device-limited profiles. */
  provisionedDevices: string[] | null
  createdAt: string
}

export type ImportWarning = "expired" | "udidMissing"

export interface ImportCustomCertificateResult {
  record: CustomCertificateRecord
  warnings: ImportWarning[]
}

export class CustomCertError extends Error {
  constructor(readonly code: "mismatch" | "missingKey" | "missingFiles" | "invalidProfile", message: string) {
    super(message)
    this.name = "CustomCertError"
  }
}

function appIdPatternOf(profile: ProvisioningProfile): string {
  const id = profile.applicationIdentifier
  if (id === null) return "*"
  const prefix = profile.identifierPrefix ?? profile.teamIdentifier
  if (prefix !== null && id.startsWith(`${prefix}.`)) return id.slice(prefix.length + 1)
  return id
}

function earlierDate(a: Date | null, b: Date | null): Date | null {
  if (a === null) return b
  if (b === null) return a
  return a.getTime() <= b.getTime() ? a : b
}

export function loadCustomCertificates(store: KeyValueStore = keychainStore()): CustomCertificateRecord[] {
  const saved = store.get<CustomCertificateRecord[]>(CERTS_KEY)
  if (!Array.isArray(saved)) return []
  return saved.filter(item => typeof item?.serial === "string" && item.serial.length > 0)
}

function saveCustomCertificates(list: CustomCertificateRecord[], store: KeyValueStore): void {
  store.set(CERTS_KEY, list)
}

export function loadActiveSigner(store: KeyValueStore = keychainStore()): ActiveSigner | null {
  const raw = store.get<ActiveSigner>(ACTIVE_SIGNER_KEY)
  if (raw === null || typeof raw !== "object") return null
  if (raw.kind === "appleId" && typeof raw.email === "string" && raw.email.length > 0) return raw
  if (raw.kind === "customCert" && typeof raw.serial === "string" && raw.serial.length > 0) return raw
  return null
}

export function saveActiveSigner(signer: ActiveSigner | null, store: KeyValueStore = keychainStore()): void {
  if (signer === null) store.remove(ACTIVE_SIGNER_KEY)
  else store.set(ACTIVE_SIGNER_KEY, signer)
}

export interface SaveParsedOptions {
  parsed: ParsedPkcs12
  profileBytes: Bytes
  deviceUdid?: string | null
  store?: KeyValueStore
  secrets?: SecretStore
  baseDir?: string
  now?: Date
}

/**
 * Validates that a parsed `.p12` matches `profileBytes`, stores private key in Keychain and
 * cert/chain/profile on disk, and records metadata in `Storage`.
 */
export function saveImportedCertificate(options: SaveParsedOptions): ImportCustomCertificateResult {
  const store = options.store ?? keychainStore()
  const secrets = options.secrets ?? defaultSecrets()
  const baseDir = options.baseDir ?? defaultBaseDir()
  const now = options.now ?? new Date()
  const { parsed, profileBytes } = options

  let profile: ProvisioningProfile
  try {
    profile = parseProvisioningProfile(profileBytes)
  } catch (error) {
    throw new CustomCertError("invalidProfile", error instanceof Error ? error.message : String(error))
  }

  if (!profileMatchesCertificate(profile, parsed.certificateDer)) {
    throw new CustomCertError("mismatch", "certificate does not match provisioning profile")
  }

  const expiry = earlierDate(parsed.notAfter, profile.expirationDate)
  const warnings: ImportWarning[] = []
  if (expiry !== null && expiry.getTime() <= now.getTime()) warnings.push("expired")
  if (
    options.deviceUdid !== undefined && options.deviceUdid !== null && options.deviceUdid.length > 0
    && profile.provisionedDevices !== null
    && !profile.provisionedDevices.some(u => u.toLowerCase() === options.deviceUdid!.toLowerCase())
  ) {
    warnings.push("udidMissing")
  }

  const serial = safeSerial(parsed.serialHex)
  const dir = `${baseDir}/${serial}`
  const manager = fm()
  if (!manager.existsSync(dir)) manager.createDirectorySync(dir, true)

  writeBytes(`${dir}/cert.der`, parsed.certificateDer)
  writeBytes(`${dir}/profile.mobileprovision`, profileBytes)
  manager.writeAsStringSync(`${dir}/chain.json`, JSON.stringify(parsed.chain.map(toBase64)))
  secrets.set(secretKey(serial), JSON.stringify(parsed.jwk))

  const teamId = profile.teamIdentifier ?? ""
  const teamName = str(profile.plist, "TeamName") ?? teamId
  const record: CustomCertificateRecord = {
    serial,
    name: parsed.commonName || profile.name || serial,
    teamId,
    teamName,
    appIdPattern: appIdPatternOf(profile),
    wildcard: isWildcardProfile(profile),
    expiresAt: expiry?.toISOString() ?? null,
    provisionedDevices: profile.provisionedDevices,
    createdAt: now.toISOString(),
  }

  const existing = loadCustomCertificates(store).filter(item => item.serial !== serial)
  existing.push(record)
  saveCustomCertificates(existing, store)

  return { record, warnings }
}

export function removeCustomCertificate(
  serial: string,
  options: { store?: KeyValueStore, secrets?: SecretStore, baseDir?: string } = {},
): CustomCertificateRecord[] {
  const store = options.store ?? keychainStore()
  const secrets = options.secrets ?? defaultSecrets()
  const baseDir = options.baseDir ?? defaultBaseDir()
  const normalized = safeSerial(serial)

  secrets.remove(secretKey(normalized))
  const dir = `${baseDir}/${normalized}`
  const manager = fm()
  if (manager.existsSync(dir)) manager.removeSync(dir)

  const remaining = loadCustomCertificates(store).filter(item => item.serial !== normalized)
  saveCustomCertificates(remaining, store)

  const active = loadActiveSigner(store)
  if (active?.kind === "customCert" && active.serial === normalized) {
    saveActiveSigner(null, store)
  }
  return remaining
}
