import {
  readStoredCertificate, saveImportedCertificate, type CustomCertificateRecord, type ImportCustomCertificateResult, type SecretStore,
} from "../cert-state"
import { parseProvisioningProfile, type ProvisioningProfile } from "../profiles"
import { parsePkcs12, type RsaJwk } from "../sign"
import type { Bytes, KeyValueStore } from "../util"

export {
  CustomCertError, loadActiveSigner, loadCustomCertificates, migrateCustomCertStateToKeychain,
  removeCustomCertificate, saveActiveSigner, saveImportedCertificate,
  type ActiveSigner, type CustomCertificateRecord, type ImportCustomCertificateResult, type ImportWarning,
  type SaveParsedOptions, type SecretStore,
} from "../cert-state"

export interface LoadedCustomCertificate {
  record: CustomCertificateRecord
  certificateDer: Bytes
  chain: Bytes[]
  jwk: RsaJwk
  profile: ProvisioningProfile
}

/** Convenience entry point: parse `.p12` + `.mobileprovision`, validate, and save. */
export async function importCustomCertificate(options: {
  p12Bytes: Bytes
  password: string
  profileBytes: Bytes
  deviceUdid?: string | null
  store?: KeyValueStore
  secrets?: SecretStore
  baseDir?: string
  now?: Date
}): Promise<ImportCustomCertificateResult> {
  const parsed = await parsePkcs12(options.p12Bytes, options.password)
  return saveImportedCertificate({
    parsed,
    profileBytes: options.profileBytes,
    deviceUdid: options.deviceUdid,
    store: options.store,
    secrets: options.secrets,
    baseDir: options.baseDir,
    now: options.now,
  })
}

export function loadCustomCertificateBundle(
  serial: string,
  options: { store?: KeyValueStore, secrets?: SecretStore, baseDir?: string } = {},
): LoadedCustomCertificate {
  const { record, certificateDer, jwk, profileBytes, readChain }: ReturnType<typeof readStoredCertificate> = readStoredCertificate(serial, options)
  const profile: ProvisioningProfile = parseProvisioningProfile(profileBytes)
  const chain: Bytes[] = readChain()

  return { record, certificateDer, chain, jwk, profile }
}
