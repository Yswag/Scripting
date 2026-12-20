import {
  installStaged, openBundleUploader, removeStaged, stageArchive, stageFolder, stagingPath,
  type BundleUploader, type DeliveryStage, type DeviceLink, type InstallProgress, type Staged,
} from "../rsd"
import { ArchiveSource, ArchiveSourceUnsupportedError, DirectorySource, untouchedBySigning, type BundleSource } from "../sign"
import { planIpaHead, planIpaTail, readZipDirectory, unpackIpa, type ZipEntry } from "../util"
import {
  archivedContents, contentsTree, NO_CONTENTS, shapeOf, signedContents, unaccounted,
  type ContentsShape, type InstallContents,
} from "./contents"
import { chooseDelivery, type DeliveryKind } from "./strategy"

export type PreparedKind = "archive" | "tree"

export interface PreparedBundle {
  kind: PreparedKind
  appPath: string
  bundleName: string
  source: BundleSource
  entries: ZipEntry[]
  pendingBytes: number
}

export type DeliveryRetry = "folder" | "unpacked"

export interface DeliveryHandlers {
  sign(prepared: PreparedBundle): Promise<void>
  onAttempt?(kind: DeliveryKind, shape: ContentsShape): void
  onRetry?(next: DeliveryRetry, error: unknown): void
  onUpload?(sent: number, total: number): void
  onInstall?(progress: InstallProgress): void
  onStage?(stage: DeliveryStage): void
}

export interface DeliveryOptions {
  unpackDirectory: string
  glue: string
  handlers: DeliveryHandlers
}

export interface Delivered {
  kind: DeliveryKind
  appPath: string
  bundleName: string
  files: number
  bytes: number
}

class Final {
  constructor(readonly cause: unknown) { }
}

function manager(): any {
  return (globalThis as any).FileManager
}

export async function prepareBundle(ipaPath: string, workDir: string, kind: PreparedKind): Promise<PreparedBundle> {
  if (kind === "archive") {
    try {
      const archive = await ArchiveSource.open(ipaPath, workDir)
      return {
        kind, appPath: archive.appPath, bundleName: archive.bundleName, source: archive,
        entries: archive.entries, pendingBytes: archive.stats.extractedBytes,
      }
    } catch (error) {
      if (!(error instanceof ArchiveSourceUnsupportedError)) throw error
    }
  }
  const unpacked = await unpackIpa(ipaPath, workDir)
  return {
    kind: "tree", appPath: unpacked.appPath, bundleName: unpacked.bundleName, source: new DirectorySource(),
    entries: readZipDirectory(ipaPath), pendingBytes: 0,
  }
}

export async function deliverApp(
  ipaPath: string, prepared: PreparedBundle, device: DeviceLink, options: DeliveryOptions,
): Promise<Delivered> {
  const { handlers } = options
  const signing = new Map<PreparedBundle, Promise<void>>()
  const signed = (target: PreparedBundle): Promise<void> => {
    let running = signing.get(target)
    if (running === undefined) {
      running = handlers.sign(target).catch((error: unknown) => { throw new Final(error) })
      running.catch(() => { })
      signing.set(target, running)
    }
    return running
  }
  const settleSigning = async (target: PreparedBundle): Promise<void> => {
    const failure = await (signing.get(target) ?? Promise.resolve()).then(() => null, (error: unknown) => error)
    if (failure instanceof Final) throw failure
  }
  let lent: boolean | null = null

  const attempt = async (target: PreparedBundle, pick: (lent: boolean) => DeliveryKind): Promise<Delivered> => {
    const head = target.kind === "archive"
      ? archivedContents(ipaPath, target.entries, target.bundleName, untouchedBySigning(target.appPath, target.source))
      : NO_CONTENTS
    const tail = signed(target).then(() => {
      const fresh = signedContents(target.appPath, head)
      const missing = target.kind === "archive" ? unaccounted(target.entries, target.bundleName, head, fresh) : []
      if (missing.length > 0) {
        throw new Error(`delivery: ${missing.length} of the archive's files are neither sent nor signed: ${missing.slice(0, 3).join(", ")}`)
      }
      return fresh
    })
    tail.catch(() => { })

    const uploader = await openBundleUploader(device, "sideinstaller-staging")
    lent = uploader.inflates
    const kind = pick(lent)
    handlers.onAttempt?.(kind, shapeOf(target.entries, target.bundleName))
    const remote = kind === "archive" ? `/PublicStaging/${target.bundleName}.ipa` : stagingPath(target.bundleName)
    let staged: Staged
    try {
      if (await uploader.exists(remote)) await uploader.removeTree(remote)
      staged = kind === "archive"
        ? await stageAsArchive(ipaPath, target, uploader, remote, head, tail, options)
        : await stageAsFolder(target, uploader, remote, head, tail, handlers)
      handlers.onStage?.("uploaded")
    } catch (error) {
      try {
        if (await uploader.exists(remote)) await uploader.removeTree(remote)
      } catch { }
      throw error
    } finally {
      await uploader.close()
      handlers.onStage?.("released")
    }

    try {
      await installStaged(device, remote, { onInstall: handlers.onInstall, onStage: handlers.onStage })
    } catch (error) {
      throw new Final(error)
    } finally {
      await removeStaged(device, remote)
    }
    return { kind, appPath: target.appPath, bundleName: target.bundleName, ...staged }
  }

  const deliveryFailure = async (target: PreparedBundle, error: unknown): Promise<unknown> => {
    if (error instanceof Final) throw error
    await settleSigning(target)
    return error
  }

  try {
    let chosen: DeliveryKind = "archive"
    let failure: unknown
    try {
      return await attempt(prepared, isLent => (chosen = chooseDelivery(shapeOf(prepared.entries, prepared.bundleName), isLent)))
    } catch (error) {
      failure = await deliveryFailure(prepared, error)
    }
    if (chosen === "archive" && lent === true) {
      handlers.onRetry?.("folder", failure)
      try {
        return await attempt(prepared, () => "folder")
      } catch (error) {
        failure = await deliveryFailure(prepared, error)
      }
    }
    if (prepared.kind === "tree") throw failure
    handlers.onRetry?.("unpacked", failure)
    const tree = await prepareBundle(ipaPath, options.unpackDirectory, "tree")
    return await attempt(tree, () => "folder")
  } catch (error) {
    throw error instanceof Final ? error.cause : error
  } finally {
    if (manager().existsSync(options.glue)) manager().removeSync(options.glue)
  }
}

async function stageAsArchive(
  ipaPath: string, target: PreparedBundle, uploader: BundleUploader, remote: string,
  head: InstallContents, tail: Promise<InstallContents>, options: DeliveryOptions,
): Promise<Staged> {
  const planned = planIpaHead({
    source: ipaPath, bundleName: target.bundleName, kept: head.files.map(file => file.path), entries: target.entries,
  })
  let written = 0
  const ranges = tail.then(async fresh => {
    const planTail = await planIpaTail({
      appPath: target.appPath, bundleName: target.bundleName, head: planned,
      fresh: fresh.files.map(file => file.path), glue: options.glue,
    })
    written = planTail.written
    return planTail.ranges
  })
  const staged = await stageArchive(uploader, remote, {
    head: planned.ranges, tail: ranges, expectedBytes: target.pendingBytes,
  }, options.handlers.onUpload)
  return { files: planned.records.length + written, bytes: staged.bytes }
}

function stageAsFolder(
  target: PreparedBundle, uploader: BundleUploader, remote: string,
  head: InstallContents, tail: Promise<InstallContents>, handlers: DeliveryHandlers,
): Promise<Staged> {
  return stageFolder(uploader, {
    head: contentsTree(remote, head, true),
    tail: tail.then(fresh => contentsTree(remote, fresh, false)),
    expectedBytes: target.pendingBytes,
  }, handlers.onUpload)
}
