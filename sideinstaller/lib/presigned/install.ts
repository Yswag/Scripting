// Installing an IPA exactly as it came: the archive goes up whole and nothing inside it is touched.
import { InstallationProxy, SERVICES, type BundleUploader, type ByteStream, type InstallProgress } from "../rsd"
import { fileSize, type PlistDict } from "../util"
import type { PresignedKind } from "./decide"
import type { IpaSignature } from "./inspect"

const STAGING_DIR = "/PublicStaging"
const REMOTE_ARCHIVE = `${STAGING_DIR}/signet-presigned.ipa`

export interface PresignedLink {
  open(serviceName: string): Promise<ByteStream>
  openUploader(): Promise<BundleUploader>
}

export interface PresignedHandlers {
  onUpload?(sent: number, total: number): void
  /** The archive is on the device and nothing has been replaced yet. */
  beforeInstall?(): Promise<void>
  onInstall?(progress: InstallProgress): void
}

/**
 * A development or ad hoc build needs `PackageType: "Developer"` for installd to read its profile. A
 * store build has none: it is installed as a customer's, with its licence and metadata alongside.
 */
export function presignedClientOptions(kind: PresignedKind, signature: IpaSignature): PlistDict {
  if (kind === "signed") return { PackageType: "Developer" }
  return {
    ...(signature.manifest.identifier === null ? {} : { CFBundleIdentifier: signature.manifest.identifier }),
    ...(signature.sinf === null ? {} : { ApplicationSINF: signature.sinf }),
    ...(signature.metadata === null ? {} : { iTunesMetadata: signature.metadata }),
  }
}

async function upload(link: PresignedLink, ipaPath: string, onUpload?: PresignedHandlers["onUpload"]): Promise<void> {
  const total = fileSize(ipaPath)
  const uploader = await link.openUploader()
  try {
    if (!(await uploader.exists(STAGING_DIR))) await uploader.makeDirectory(STAGING_DIR)
    if (await uploader.exists(REMOTE_ARCHIVE)) await uploader.removeTree(REMOTE_ARCHIVE)
    const sent = await uploader.uploadFile(ipaPath, REMOTE_ARCHIVE, bytes => onUpload?.(bytes, total))
    if (sent !== total) throw new Error(`presigned: the archive went up as ${sent} of ${total} bytes`)
  } finally {
    await uploader.close()
  }
}

async function removeArchive(link: PresignedLink): Promise<void> {
  try {
    const uploader = await link.openUploader()
    try {
      if (await uploader.exists(REMOTE_ARCHIVE)) await uploader.removeTree(REMOTE_ARCHIVE)
    } finally {
      await uploader.close()
    }
  } catch { }
}

export async function installPresigned(
  link: PresignedLink, ipaPath: string, kind: PresignedKind, signature: IpaSignature, handlers: PresignedHandlers = {},
): Promise<void> {
  try {
    await upload(link, ipaPath, handlers.onUpload)
    await handlers.beforeInstall?.()
    const proxy = await InstallationProxy.connect(await link.open(SERVICES.installationProxy), "signet-presigned")
    try {
      await proxy.install(REMOTE_ARCHIVE, {
        onProgress: handlers.onInstall,
        clientOptions: presignedClientOptions(kind, signature),
      })
    } finally {
      await proxy.disconnect()
    }
  } finally {
    await removeArchive(link)
  }
}
