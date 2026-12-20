import { RandomAccessFile, fileSize } from "./file"

export type ZipEntryType = "file" | "directory" | "symlink"

export const ZIP_STORED = 0
export const ZIP_DEFLATED = 8

export interface ZipEntry {
  path: string
  type: ZipEntryType
  method: number
  flags: number
  crc: number
  compressedSize: number
  size: number
  modified: number
  headerOffset: number
  dataOffset: number
}

export class ZipFormatError extends Error {
  constructor(archivePath: string, problem: string) {
    super(`zip: ${archivePath}: ${problem}`)
    this.name = "ZipFormatError"
  }
}

const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const END_SIZE = 22
const END_SEARCH = END_SIZE + 0xffff
const LOCAL_SIZE = 30
const CENTRAL_SIZE = 46
const S_IFMT = 0o170000
const S_IFLNK = 0o120000
const HOST_UNIX = 3

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function dosTime(date: number, time: number): number {
  return new Date(
    1980 + (date >> 9), ((date >> 5) & 0x0f) - 1, date & 0x1f,
    time >> 11, (time >> 5) & 0x3f, (time & 0x1f) * 2,
  ).getTime()
}

const decoder = new TextDecoder("utf-8")

export function readZipDirectory(archivePath: string): ZipEntry[] {
  const size = fileSize(archivePath)
  const file = new RandomAccessFile(archivePath)
  try {
    const tailStart = Math.max(0, size - END_SEARCH)
    const tail = file.read(tailStart, size - tailStart)
    const tailView = view(tail)
    let at = -1
    for (let i = tail.length - END_SIZE; i >= 0; i--) {
      if (tailView.getUint32(i, true) === END) {
        at = i
        break
      }
    }
    if (at < 0) throw new ZipFormatError(archivePath, "no end of central directory")
    const count = tailView.getUint16(at + 10, true)
    const length = tailView.getUint32(at + 12, true)
    const offset = tailView.getUint32(at + 16, true)
    if (count === 0xffff || length === 0xffffffff || offset === 0xffffffff) {
      throw new ZipFormatError(archivePath, "zip64 archives are not handled")
    }

    const directory = file.read(offset, length)
    const directoryView = view(directory)
    const entries: ZipEntry[] = []
    let position = 0
    for (let index = 0; index < count; index++) {
      if (position + CENTRAL_SIZE > directory.length || directoryView.getUint32(position, true) !== CENTRAL) {
        throw new ZipFormatError(archivePath, `malformed central directory at entry ${index}`)
      }
      const madeBy = directoryView.getUint16(position + 4, true)
      const flags = directoryView.getUint16(position + 8, true)
      const method = directoryView.getUint16(position + 10, true)
      const time = directoryView.getUint16(position + 12, true)
      const date = directoryView.getUint16(position + 14, true)
      const crc = directoryView.getUint32(position + 16, true)
      const compressedSize = directoryView.getUint32(position + 20, true)
      const uncompressed = directoryView.getUint32(position + 24, true)
      const nameLength = directoryView.getUint16(position + 28, true)
      const extraLength = directoryView.getUint16(position + 30, true)
      const commentLength = directoryView.getUint16(position + 32, true)
      const external = directoryView.getUint32(position + 38, true)
      const headerOffset = directoryView.getUint32(position + 42, true)
      if (flags & 1) throw new ZipFormatError(archivePath, "encrypted entries are not handled")
      const path = decoder.decode(directory.subarray(position + CENTRAL_SIZE, position + CENTRAL_SIZE + nameLength))
      position += CENTRAL_SIZE + nameLength + extraLength + commentLength

      const mode = (madeBy >> 8) === HOST_UNIX ? external >>> 16 : 0
      const type: ZipEntryType = path.endsWith("/") ? "directory" : (mode & S_IFMT) === S_IFLNK ? "symlink" : "file"
      entries.push({
        path, type, method, flags, crc, compressedSize, size: uncompressed,
        modified: dosTime(date, time), headerOffset, dataOffset: 0,
      })
    }

    for (const entry of entries) {
      const header = file.read(entry.headerOffset, LOCAL_SIZE)
      const headerView = view(header)
      if (headerView.getUint32(0, true) !== LOCAL) throw new ZipFormatError(archivePath, `no local header for ${entry.path}`)
      entry.dataOffset = entry.headerOffset + LOCAL_SIZE + headerView.getUint16(26, true) + headerView.getUint16(28, true)
    }
    return entries
  } finally {
    file.close()
  }
}

export async function extractZipEntries(archivePath: string, paths: string[], destination: string): Promise<void> {
  const value: any = (globalThis as any).Archive
  if (value === undefined) throw new Error("zip: this build has no Archive")
  const archive = value.openForMode(archivePath, "read")
  for (const path of paths) await archive.extractTo(path, `${destination}/${path}`)
}
