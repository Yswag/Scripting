import type { DeviceLink } from "./device"
import { InstallationProxy, type InstallProgress } from "./installation"
import { SERVICES } from "./stream"
import { openBundleUploader, treeBytes, type BundleUploader, type UploadTree } from "./uploader"
import { rangesLength, type FileRange } from "../util"

export type DeliveryStage = "uploaded" | "released" | "installRequested" | "installStarted"

export interface StagedParts<T> {
  head: T
  tail: Promise<T>
  expectedBytes: number
}

export interface Staged {
  files: number
  bytes: number
}

type OnUpload = (sent: number, total: number) => void

export async function stageArchive(
  uploader: BundleUploader, remote: string, parts: StagedParts<FileRange[]>, onUpload?: OnUpload,
): Promise<Staged> {
  parts.tail.catch(() => { })
  const headBytes = rangesLength(parts.head)
  let total = headBytes + parts.expectedBytes
  const report = (bytes: number) => onUpload?.(bytes, total)
  let sent: number
  if (uploader.appends) {
    const head = uploader.uploadRanges(parts.head, remote, report)
    head.catch(() => { })
    let tail: FileRange[]
    try {
      tail = await parts.tail
    } catch (error) {
      await head.catch(() => 0)
      throw error
    }
    total = headBytes + rangesLength(tail)
    const headSent = await head
    if (headSent !== headBytes) throw new Error(`delivery: ${remote} went up as ${headSent} of ${headBytes} bytes before the signed part`)
    sent = headSent + await uploader.uploadRanges(tail, remote, bytes => report(headSent + bytes), { append: true })
  } else {
    const ranges = [...parts.head, ...await parts.tail]
    total = rangesLength(ranges)
    sent = await uploader.uploadRanges(ranges, remote, report)
  }
  if (sent !== total) throw new Error(`delivery: ${remote} went up as ${sent} of ${total} bytes`)
  report(sent)
  return { files: 1, bytes: sent }
}

export async function stageFolder(
  uploader: BundleUploader, parts: StagedParts<UploadTree>, onUpload?: OnUpload,
): Promise<Staged> {
  parts.tail.catch(() => { })
  let total = treeBytes(parts.head) + parts.expectedBytes
  const head = await uploader.uploadTree(parts.head, sent => onUpload?.(sent, total))
  const tailTree = await parts.tail
  total = head.bytes + treeBytes(tailTree)
  const tail = await uploader.uploadTree(tailTree, sent => onUpload?.(head.bytes + sent, total))
  onUpload?.(total, total)
  return { files: head.files + tail.files, bytes: head.bytes + tail.bytes }
}

export async function installStaged(
  device: DeviceLink, remote: string,
  options: { onInstall?: (progress: InstallProgress) => void, onStage?: (stage: DeliveryStage) => void } = {},
): Promise<void> {
  const installer = await InstallationProxy.connect(await device.open(SERVICES.installationProxy), "installer")
  options.onStage?.("installRequested")
  let started = false
  try {
    await installer.install(remote, {
      onProgress: progress => {
        if (!started) {
          started = true
          options.onStage?.("installStarted")
        }
        options.onInstall?.(progress)
      },
    })
  } finally {
    await installer.disconnect()
  }
}

export async function removeStaged(device: DeviceLink, remote: string): Promise<void> {
  try {
    const cleanup = await openBundleUploader(device, "sideinstaller-cleanup")
    try {
      if (await cleanup.exists(remote)) await cleanup.removeTree(remote)
    } finally {
      await cleanup.close()
    }
  } catch { }
}
