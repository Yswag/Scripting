import type { RsaJwk } from "../sign"
import { fromBase64, keychainStore, type Bytes, type KeyValueStore } from "../util"
import { defaultBaseDir, defaultSecrets, fm, readBytes, safeSerial, secretKey, type SecretStore } from "./files"
import { CustomCertError, loadCustomCertificates, type CustomCertificateRecord } from "./store"

interface StoredCertificate {
  record: CustomCertificateRecord
  jwk: RsaJwk
  certificateDer: Bytes
  profileBytes: Bytes
  readChain(): Bytes[]
}

function readChain(path: string): Bytes[] {
  const manager: typeof FileManager = fm()
  if (!manager.existsSync(path)) return []
  try {
    const parsed: unknown = JSON.parse(manager.readAsStringSync(path))
    return Array.isArray(parsed) ? parsed.map(fromBase64) : []
  } catch {
    return []
  }
}

export function readStoredCertificate(
  serial: string,
  options: { store?: KeyValueStore, secrets?: SecretStore, baseDir?: string } = {},
): StoredCertificate {
  const store: KeyValueStore = options.store ?? keychainStore()
  const secrets: SecretStore = options.secrets ?? defaultSecrets()
  const baseDir: string = options.baseDir ?? defaultBaseDir()
  const normalized: string = safeSerial(serial)
  const record: CustomCertificateRecord | undefined = loadCustomCertificates(store).find(item => item.serial === normalized)
  if (record === undefined) {
    throw new CustomCertError("missingFiles", `custom certificate ${normalized} not found`)
  }

  const dir: string = `${baseDir}/${normalized}`
  const manager: typeof FileManager = fm()
  if (!manager.existsSync(`${dir}/cert.der`) || !manager.existsSync(`${dir}/profile.mobileprovision`)) {
    throw new CustomCertError("missingFiles", `certificate files missing for ${record.name}`)
  }

  const rawJwk: string | null = secrets.get(secretKey(normalized))
  if (rawJwk === null) {
    throw new CustomCertError("missingKey", `private key missing in Keychain for ${record.name}`)
  }

  return {
    record,
    jwk: JSON.parse(rawJwk) as RsaJwk,
    certificateDer: readBytes(`${dir}/cert.der`),
    profileBytes: readBytes(`${dir}/profile.mobileprovision`),
    readChain: () => readChain(`${dir}/chain.json`),
  }
}
