import { savedSigningKey } from "./apple"
import { listsCertificate, splitApplicationIdentifier, type InstalledRecord } from "./apps"
import { loadCustomCertificateBundle } from "./custom-certs"
import { readableProfiles } from "./refresh"
import { InstallationProxy, MisagentClient, SERVICES, replaceDocument, withAppContainer, type ServiceOpener } from "./rsd"
import {
  certificatePublicKey, certificateSerialsOf, isExpired, keyFromJwk, signExecutable,
  type ProvisioningProfile, type RsaJwk, type RsaKey,
} from "./sign"
import { StepError } from "./step-error"
import { archivePath, str, type Bytes } from "./util"

const LABEL = "signet-addon"
const ADD_ON_NAME = "SignetJIT.dylib"
const ADD_ON_FOLDER = "Tweaks/UIAddOns"
const MINIMUM_VERSION: readonly number[] = [3, 8, 17]

export const JIT_ADD_ON_SOURCE = `addons/livecontainer/${ADD_ON_NAME}`

export interface AddOnSigner {
  certificate: Bytes
  chain: Bytes[]
  teamId: string | null
  privateKey: RsaKey
}

export function supportsAddOns(version: string): boolean {
  const parts: number[] = version.split(".").map(part => Number.parseInt(part, 10) || 0)
  for (const [index, wanted] of MINIMUM_VERSION.entries()) {
    const actual: number = parts[index] ?? 0
    if (actual !== wanted) return actual > wanted
  }
  return true
}

function holdsKey(certificate: Bytes, key: RsaKey): boolean {
  try {
    return certificatePublicKey(certificate).modulus === key.modulus
  } catch {
    return false
  }
}

export function signerFromProfiles(
  { identifier, certificateSerial }: Pick<InstalledRecord, "identifier" | "certificateSerial">,
  jwk: RsaJwk, profiles: readonly ProvisioningProfile[],
): AddOnSigner | null {
  const privateKey: RsaKey = keyFromJwk(jwk)
  const usable = profiles.flatMap(profile => {
    const covers: string | undefined = splitApplicationIdentifier(profile.applicationIdentifier ?? "")?.applicationIdentifier
    if (covers !== identifier || isExpired(profile)) return []
    return profile.developerCertificates
      .filter(certificate => holdsKey(certificate, privateKey))
      .map(certificate => ({ profile, certificate }))
  })
  const chosen = usable.find(({ profile, certificate }) =>
    listsCertificate(certificateSerial, certificateSerialsOf({ ...profile, developerCertificates: [certificate] }))) ?? usable[0]
  if (chosen === undefined) return null
  const { profile, certificate } = chosen
  return {
    certificate,
    chain: profile.developerCertificates.filter(candidate => candidate !== certificate),
    teamId: profile.teamIdentifier,
    privateKey,
  }
}

function customSigner(serial: string | null): AddOnSigner | null {
  if (serial === null) return null
  try {
    const bundle = loadCustomCertificateBundle(serial)
    return {
      certificate: bundle.certificateDer,
      chain: bundle.chain,
      teamId: bundle.profile.teamIdentifier,
      privateKey: keyFromJwk(bundle.jwk),
    }
  } catch {
    return null
  }
}

async function signerOf(device: ServiceOpener, record: InstalledRecord): Promise<AddOnSigner | null> {
  if (record.signerKind === "customCert") return customSigner(record.certificateSerial)
  const jwk: RsaJwk | null = savedSigningKey(record.account)
  if (jwk === null) return null
  const store: MisagentClient = await MisagentClient.connect(await device.open(SERVICES.misagent), LABEL)
  try {
    return signerFromProfiles(record, jwk, readableProfiles(await store.copyAll()))
  } finally {
    await store.disconnect()
  }
}

async function installedVersion(device: ServiceOpener, identifier: string): Promise<string | null> {
  const proxy: InstallationProxy = await InstallationProxy.connect(await device.open(SERVICES.installationProxy), LABEL)
  try {
    const info = (await proxy.lookup([identifier]))[identifier]
    return info === undefined ? null : str(info, "CFBundleShortVersionString") ?? null
  } finally {
    await proxy.disconnect()
  }
}

async function signedCopy(source: string, identifier: string, signer: AddOnSigner): Promise<Bytes> {
  const manager: any = (globalThis as any).FileManager
  const path: string = archivePath(ADD_ON_NAME)
  if (manager.existsSync(path)) manager.removeSync(path)
  manager.copyFileSync(source, path)
  try {
    await signExecutable(path, {
      entitlements: null, infoPlist: null, codeResources: null, identifier, ...signer,
    })
    return new Uint8Array(manager.readAsBytesSync(path))
  } finally {
    manager.removeSync(path)
  }
}

export async function installJitAddOn(
  device: ServiceOpener, record: InstalledRecord, source: string,
  findSigner: typeof signerOf = signerOf,
): Promise<void> {
  const version: string | null = await installedVersion(device, record.identifier)
  if (version !== null && !supportsAddOns(version)) throw new StepError("jitAddOn.outdated", { version })
  const signer: AddOnSigner | null = await findSigner(device, record)
  if (signer === null) throw new StepError("jitAddOn.noCertificate", { name: record.name })
  const signed: Bytes = await signedCopy(source, record.identifier, signer)

  const path: string = `${ADD_ON_FOLDER}/${ADD_ON_NAME}`
  await withAppContainer(device, record.identifier, "documents", async afc => {
    await replaceDocument(afc, path, signed)
    const disabled: string = `/Documents/${path}.disabled`
    if (await afc.exists(disabled)) await afc.removePath(disabled)
  })
}
