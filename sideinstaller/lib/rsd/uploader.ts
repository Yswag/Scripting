import type { AfcSession, ConnectionLender } from "../tunnel"
import type { LendOperation } from "../pyhost"
import { fileSize, rangesLength, readFileChunks, readFileRanges, temporaryRoot, writeFileRanges, type Bytes, type FileRange } from "../util"
import { AFC_MODE, AFC_OPCODE, AfcClient, AfcError } from "./afc"
import type { DeviceLink, NativeServiceSession } from "./device"
import { requireService } from "./rsd"
import { SERVICES, TunnelStream, type ByteStream } from "./stream"

const LENT_PROGRESS_MS = 250

export interface TreeFile {
  remotePath: string
  ranges: FileRange[]
}

export interface UploadTree {
  directories: string[]
  files: TreeFile[]
}

export interface UploadedTree {
  files: number
  bytes: number
}

export interface BundleUploader {
  exists(remotePath: string): Promise<boolean>
  removeTree(remotePath: string): Promise<void>
  makeDirectory(remotePath: string): Promise<void>
  uploadFile(localPath: string, remotePath: string, onBytes: (sent: number) => void): Promise<number>
  uploadRanges(ranges: FileRange[], remotePath: string, onBytes: (sent: number) => void, options?: { append?: boolean }): Promise<number>
  uploadTree(tree: UploadTree, onBytes: (sent: number, total: number) => void): Promise<UploadedTree>
  readonly appends: boolean
  readonly inflates: boolean
  close(): Promise<void>
}

export function treeBytes(tree: UploadTree): number {
  return tree.files.reduce((sum, file) => sum + rangesLength(file.ranges), 0)
}

async function uploadTreeInOrder(
  uploader: Pick<BundleUploader, "makeDirectory" | "uploadRanges">, tree: UploadTree, onBytes: (sent: number, total: number) => void,
): Promise<UploadedTree> {
  const total = treeBytes(tree)
  for (const directory of tree.directories) await uploader.makeDirectory(directory)
  let done = 0
  for (const file of tree.files) {
    const expected = rangesLength(file.ranges)
    const sent = await uploader.uploadRanges(file.ranges, file.remotePath, bytes => onBytes(done + bytes, total))
    if (sent !== expected) throw new Error(`afc: ${file.remotePath} went up as ${sent} of ${expected} bytes`)
    done += sent
  }
  onBytes(done, total)
  return { files: tree.files.length, bytes: done }
}

interface NativeAfc {
  stat(remotePath: string): Promise<{ st_ifmt?: string }>
  readDirectory(remotePath: string): Promise<string[]>
  remove(remotePath: string): Promise<void>
  makeDirectory(remotePath: string): Promise<void>
  upload(options: {
    localPath: string, remotePath: string, onProgress: (progress: { bytesTransferred: number }) => void,
  }): { result: Promise<{ bytesTransferred: number }> }
  close(): Promise<void>
}

export function afcUploader(client: AfcClient): BundleUploader {
  const write = async (chunks: Iterable<Bytes>, remotePath: string, onBytes: (sent: number) => void, append = false): Promise<number> => {
    const handle = await client.open(remotePath, append ? AFC_MODE.Append : AFC_MODE.WrOnly)
    let sent = 0
    try {
      for (const chunk of chunks) {
        try {
          await client.write(handle, chunk)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          throw new Error(`afc: writing ${remotePath} (${chunk.length} bytes at ${sent}) failed: ${message}`)
        }
        sent += chunk.length
        onBytes(sent)
      }
    } finally {
      await client.close(handle)
    }
    return sent
  }
  const uploader: BundleUploader = {
    exists: remotePath => client.exists(remotePath),
    removeTree: remotePath => client.removePathAndContents(remotePath),
    makeDirectory: remotePath => client.makeDir(remotePath),
    uploadFile: (localPath, remotePath, onBytes) => write(readFileChunks(localPath), remotePath, onBytes),
    uploadRanges: (ranges, remotePath, onBytes, options) => write(readFileRanges(ranges), remotePath, onBytes, options?.append === true),
    uploadTree: (tree, onBytes) => uploadTreeInOrder(uploader, tree, onBytes),
    appends: true,
    inflates: false,
    close: () => client.disconnect(),
  }
  return uploader
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>(resolve => { setTimeout(() => resolve(), ms) })
}

function asAfcError(error: unknown, operation: number): unknown {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === "number" ? new AfcError(BigInt(code), operation) : error
}

async function asAfc(operation: number, work: Promise<unknown>): Promise<void> {
  try {
    await work
  } catch (error) {
    throw asAfcError(error, operation)
  }
}

export function lentAfcUploader(client: AfcClient, session: AfcSession): BundleUploader {
  return sessionUploader(session, async () => {
    try {
      client.continueFrom(await session.end())
    } finally {
      await client.disconnect()
    }
  })
}

function sessionUploader(session: AfcSession, close: () => Promise<void>): BundleUploader {
  const upload = async (operation: LendOperation & { kind: "upload" }, onBytes: (sent: number) => void): Promise<number> => {
    const size = operation.size
    let finished = false
    let reported = 0
    const running = session.operation(operation).finally(() => { finished = true })
    const settled = running.then(() => { }, () => { })
    const reporting = (async () => {
      while (!finished) {
        await Promise.race([sleep(LENT_PROGRESS_MS), settled])
        if (finished) break
        const bytes = Math.min(await session.progress().catch(() => reported), size)
        if (!finished && bytes > reported) {
          reported = bytes
          onBytes(bytes)
        }
      }
    })()
    try {
      const sent = (await running).bytes ?? 0
      onBytes(sent)
      return sent
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`afc: uploading ${operation.path} failed: ${message}`)
    } finally {
      await reporting
    }
  }
  const uploadTree = async (tree: UploadTree, onBytes: (sent: number, total: number) => void): Promise<UploadedTree> => {
    const total = treeBytes(tree)
    let finished = false
    let completed = 0
    let reported = 0
    const report = (bytes: number) => {
      const value = Math.min(Math.max(bytes, reported), total)
      if (value > reported || bytes === total) {
        reported = value
        onBytes(value, total)
      }
    }
    const directories = tree.directories.map(path =>
      asAfc(AFC_OPCODE.MakeDir, session.operation({ kind: "mkdir", path })))
    const files = tree.files.map(file => {
      const size = rangesLength(file.ranges)
      return session.operation({ kind: "upload", path: file.remotePath, parts: file.ranges, size }).then(result => {
        const sent = result.bytes ?? 0
        if (sent !== size) throw new Error(`afc: ${file.remotePath} went up as ${sent} of ${size} bytes`)
        completed += sent
        return sent
      }, (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`afc: uploading ${file.remotePath} failed: ${message}`)
      })
    })
    const all = Promise.allSettled([...directories, ...files]).finally(() => { finished = true })
    const reporting = (async () => {
      while (!finished) {
        await Promise.race([sleep(LENT_PROGRESS_MS), all])
        if (finished) break
        const flying = await session.progress().catch(() => 0)
        if (!finished) report(completed + flying)
      }
    })()
    const outcomes = await all
    await reporting
    const failure = outcomes.find(outcome => outcome.status === "rejected") as PromiseRejectedResult | undefined
    if (failure !== undefined) throw failure.reason
    report(completed)
    return { files: tree.files.length, bytes: completed }
  }
  return {
    uploadTree,
    inflates: true,
    exists: async remotePath => (await session.operation({ kind: "exists", path: remotePath })).exists === true,
    removeTree: async remotePath => {
      await asAfc(AFC_OPCODE.RemovePathAndContents, session.operation({ kind: "remove", path: remotePath }))
    },
    makeDirectory: async remotePath => {
      await asAfc(AFC_OPCODE.MakeDir, session.operation({ kind: "mkdir", path: remotePath }))
    },
    uploadFile: (localPath, remotePath, onBytes) =>
      upload({ kind: "upload", path: remotePath, local: localPath, size: fileSize(localPath) }, onBytes),
    uploadRanges: (ranges, remotePath, onBytes, options) =>
      upload({ kind: "upload", path: remotePath, parts: ranges, size: rangesLength(ranges), append: options?.append === true }, onBytes),
    appends: true,
    close,
  }
}

export interface ServiceLink {
  open(serviceName: string): Promise<ByteStream>
  lender?: ConnectionLender
  openAfcSession?: () => Promise<AfcSession>
}

export async function openBundleUploader(device: DeviceLink, label: string): Promise<BundleUploader> {
  if (device.hasNativeSession) return openNativeAfcUploader(device)
  return openServiceUploader(device, label)
}

export async function openServiceUploader(link: ServiceLink, label: string): Promise<BundleUploader> {
  if (link.openAfcSession !== undefined) {
    const session = await link.openAfcSession()
    return sessionUploader(session, async () => { await session.end() })
  }
  const stream = await link.open(SERVICES.afc)
  const client = await AfcClient.connect(stream, label)
  if (link.lender !== undefined && stream instanceof TunnelStream) {
    try {
      return lentAfcUploader(client, await link.lender.lendAfc(stream.connection, client.packetNumber))
    } catch {
      return afcUploader(client)
    }
  }
  return afcUploader(client)
}

export async function openNativeAfcUploader(device: DeviceLink): Promise<BundleUploader> {
  const { port } = requireService(device.handshake, SERVICES.afc)
  const session = await device.nativeSession()
  const service = await session.openService({ port, serviceName: SERVICES.afc, label: "signet-upload" })
  try {
    return nativeAfcUploader(service, await service.connection.openAFC())
  } catch (error) {
    await service.close()
    throw error
  }
}

function nativeAfcUploader(service: NativeServiceSession, afc: NativeAfc): BundleUploader {
  const isDirectory = async (remotePath: string): Promise<boolean> =>
    (await afc.stat(remotePath)).st_ifmt === "S_IFDIR"

  const uploadFile = async (localPath: string, remotePath: string, onBytes: (sent: number) => void): Promise<number> => {
    const task = afc.upload({ localPath, remotePath, onProgress: progress => onBytes(progress.bytesTransferred) })
    return (await task.result).bytesTransferred
  }

  const removeTree = async (remotePath: string): Promise<void> => {
    if (await isDirectory(remotePath)) {
      for (const name of await afc.readDirectory(remotePath)) {
        if (name !== "." && name !== "..") await removeTree(`${remotePath}/${name}`)
      }
    }
    await afc.remove(remotePath)
  }

  const uploader: BundleUploader = {
    exists: async remotePath => {
      try {
        await afc.stat(remotePath)
        return true
      } catch {
        return false
      }
    },
    removeTree,
    makeDirectory: remotePath => afc.makeDirectory(remotePath),
    uploadFile,
    uploadTree: (tree, onBytes) => uploadTreeInOrder(uploader, tree, onBytes),
    appends: false,
    inflates: false,
    uploadRanges: async (ranges, remotePath, onBytes, options) => {
      if (options?.append === true) throw new Error("afc: the native connection cannot append to a file")
      const whole = ranges.length === 1 && ranges[0].offset === 0 && ranges[0].inflate === undefined
        && ranges[0].length === fileSize(ranges[0].path)
      if (whole) return uploadFile(ranges[0].path, remotePath, onBytes)
      const joined = `${temporaryRoot()}/joined-${Date.now()}.bin`
      try {
        writeFileRanges(ranges, joined)
        return await uploadFile(joined, remotePath, onBytes)
      } finally {
        const manager: any = (globalThis as any).FileManager
        if (manager.existsSync(joined)) manager.removeSync(joined)
      }
    },
    close: async () => {
      try {
        await afc.close()
      } finally {
        await service.close()
      }
    },
  }
  return uploader
}
