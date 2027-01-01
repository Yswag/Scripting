import { InstallationProxy, SERVICES, openServiceUploader, type BundleUploader, type InstallProgress, type UploadTree } from "../rsd"
import { fileSize } from "../util"
import type { TvSession } from "./session"

const STAGING_DIR = "/PublicStaging"

export interface UploadProgress {
  bytes: number
  total: number
}

export interface UploadResult {
  files: number
  bytes: number
  remotePath: string
}

export interface TvInstallHooks {
  onUpload?: (progress: UploadProgress) => void
  onInstall?: (progress: InstallProgress) => void
}

export function tvStagingPath(bundleName: string): string {
  const trimmed = bundleName.replace(/^\/+|\/+$/g, "")
  if (trimmed.length === 0) throw new Error("Apple TV install: empty bundle name")
  return `${STAGING_DIR}/${trimmed}`
}

function collectTree(appPath: string, remoteApp: string): UploadTree {
  const fm: any = (globalThis as any).FileManager
  const directories: string[] = []
  const files: UploadTree["files"] = []

  const walk = (localDir: string, remoteDir: string): void => {
    const names: string[] = fm.readDirectorySync(localDir)
    for (const name of names.slice().sort()) {
      if (name === "." || name === "..") continue
      const local = `${localDir}/${name}`
      const remote = `${remoteDir}/${name}`
      if (fm.isDirectorySync(local)) {
        directories.push(remote)
        walk(local, remote)
      } else {
        files.push({
          remotePath: remote,
          ranges: [{ path: local, offset: 0, length: fileSize(local) }],
        })
      }
    }
  }

  walk(appPath, remoteApp)
  return { directories: [remoteApp, ...directories], files }
}

export function openTvUploader(session: TvSession): Promise<BundleUploader> {
  return openServiceUploader({
    open: serviceName => session.open(serviceName),
    ...(session.lender === null ? {} : { lender: session.lender }),
  }, "Signet")
}

export async function preflightTvInstall(session: TvSession): Promise<void> {
  const uploader = await openTvUploader(session)
  try {
    if (!(await uploader.exists(STAGING_DIR))) await uploader.makeDirectory(STAGING_DIR)
  } finally {
    await uploader.close()
  }
}

export async function uploadAppToTv(
  session: TvSession,
  appPath: string,
  bundleName: string,
  onProgress?: (progress: UploadProgress) => void,
): Promise<UploadResult> {
  const uploader = await openTvUploader(session)

  try {
    const remoteApp = tvStagingPath(bundleName)
    if (!(await uploader.exists(STAGING_DIR))) await uploader.makeDirectory(STAGING_DIR)
    if (await uploader.exists(remoteApp)) await uploader.removeTree(remoteApp)

    const tree = collectTree(appPath, remoteApp)
    const uploaded = await uploader.uploadTree(tree, (sent, total) => {
      onProgress?.({ bytes: sent, total })
    })
    return { files: uploaded.files, bytes: uploaded.bytes, remotePath: remoteApp }
  } finally {
    await uploader.close()
  }
}

export async function installStagedOnTv(
  session: TvSession,
  bundleName: string,
  identifier: string,
  onProgress?: (progress: InstallProgress) => void,
): Promise<void> {
  const stream = await session.open(SERVICES.installationProxy)
  const proxy = await InstallationProxy.connect(stream, "Signet")
  try {
    const target = tvStagingPath(bundleName)
    const installed = await proxy.isInstalled(identifier).catch(() => false)
    const options = onProgress === undefined ? {} : { onProgress }
    if (installed) await proxy.upgrade(target, options)
    else await proxy.install(target, options)
  } finally {
    await proxy.disconnect()
  }
}

export async function installAppOnTv(
  session: TvSession,
  appPath: string,
  bundleName: string,
  identifier: string,
  hooks: TvInstallHooks = {},
): Promise<UploadResult> {
  const uploaded = await uploadAppToTv(session, appPath, bundleName, hooks.onUpload)
  await installStagedOnTv(session, bundleName, identifier, hooks.onInstall)
  return uploaded
}
