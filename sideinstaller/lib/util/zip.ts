import type { Bytes } from "./bytes"

export interface ZipIndexEntry {
  name: string
  method: number
  flags: number
  crc: number
  compressedSize: number
  size: number
  localHeaderOffset: number
  mode: number
}

const EOCD = 0x06054b50
const ZIP64_LOCATOR = 0x07064b50
const ZIP64_EOCD = 0x06064b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
const EOCD_SEARCH = 22 + 0xffff
const MAX32 = 0xffffffff
const MAX16 = 0xffff

function open(path: string): any {
  const entity: any = (globalThis as any).FileEntity
  if (entity === undefined) throw new Error("zip: this build has no FileEntity")
  return entity.openForReading(path)
}

function readAt(handle: any, offset: number, length: number): Bytes {
  if (!handle.seek(offset)) throw new Error(`zip: cannot seek to ${offset}`)
  const data: any = handle.read(length)
  const raw: any = data?.toUint8Array?.() ?? new Uint8Array(0)
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer)
  if (bytes.length !== length) throw new Error(`zip: read ${bytes.length} of ${length} bytes at ${offset}`)
  return bytes
}

function u64(view: DataView, at: number): number {
  return view.getUint32(at, true) + view.getUint32(at + 4, true) * 0x100000000
}

function fileSize(path: string): number {
  return Number((globalThis as any).FileManager.statSync(path).size ?? 0)
}

function locateDirectory(handle: any, size: number): { offset: number, length: number, count: number } {
  const tailLength = Math.min(size, EOCD_SEARCH)
  const tail = readAt(handle, size - tailLength, tailLength)
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  let at = -1
  for (let i = tail.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === EOCD) {
      at = i
      break
    }
  }
  if (at === -1) throw new Error("zip: no end of central directory record")
  let count = view.getUint16(at + 10, true)
  let length = view.getUint32(at + 12, true)
  let offset = view.getUint32(at + 16, true)
  if (count === MAX16 || length === MAX32 || offset === MAX32) {
    const locatorAt = at - 20
    if (locatorAt < 0 || view.getUint32(locatorAt, true) !== ZIP64_LOCATOR) throw new Error("zip: zip64 locator missing")
    const recordOffset = u64(view, locatorAt + 8)
    const record = readAt(handle, recordOffset, 56)
    const recordView = new DataView(record.buffer, record.byteOffset, record.byteLength)
    if (recordView.getUint32(0, true) !== ZIP64_EOCD) throw new Error("zip: zip64 end of central directory missing")
    count = u64(recordView, 32)
    length = u64(recordView, 40)
    offset = u64(recordView, 48)
  }
  return { offset, length, count }
}

function zip64Fields(extra: DataView, start: number, end: number, entry: ZipIndexEntry): void {
  let at = start
  while (at + 4 <= end) {
    const id = extra.getUint16(at, true)
    const length = extra.getUint16(at + 2, true)
    if (id === 0x0001) {
      let field = at + 4
      if (entry.size === MAX32) { entry.size = u64(extra, field); field += 8 }
      if (entry.compressedSize === MAX32) { entry.compressedSize = u64(extra, field); field += 8 }
      if (entry.localHeaderOffset === MAX32) entry.localHeaderOffset = u64(extra, field)
      return
    }
    at += 4 + length
  }
}

export function readZipIndex(path: string): Map<string, ZipIndexEntry> {
  const handle = open(path)
  try {
    const { offset, length, count } = locateDirectory(handle, fileSize(path))
    const directory = readAt(handle, offset, length)
    const view = new DataView(directory.buffer, directory.byteOffset, directory.byteLength)
    const decoder = new TextDecoder()
    const entries = new Map<string, ZipIndexEntry>()
    let at = 0
    for (let i = 0; i < count; i++) {
      if (view.getUint32(at, true) !== CENTRAL) throw new Error(`zip: central directory entry ${i} is malformed`)
      const nameLength = view.getUint16(at + 28, true)
      const extraLength = view.getUint16(at + 30, true)
      const commentLength = view.getUint16(at + 32, true)
      const entry: ZipIndexEntry = {
        name: decoder.decode(directory.subarray(at + 46, at + 46 + nameLength)),
        method: view.getUint16(at + 10, true),
        flags: view.getUint16(at + 8, true),
        crc: view.getUint32(at + 16, true),
        compressedSize: view.getUint32(at + 20, true),
        size: view.getUint32(at + 24, true),
        localHeaderOffset: view.getUint32(at + 42, true),
        mode: view.getUint32(at + 38, true) >>> 16,
      }
      zip64Fields(view, at + 46 + nameLength, at + 46 + nameLength + extraLength, entry)
      entries.set(entry.name, entry)
      at += 46 + nameLength + extraLength + commentLength
    }
    return entries
  } finally {
    handle.close()
  }
}

export function zipDataOffset(path: string, entry: ZipIndexEntry): number {
  const handle = open(path)
  try {
    const header = readAt(handle, entry.localHeaderOffset, 30)
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
    if (view.getUint32(0, true) !== LOCAL) throw new Error(`zip: ${entry.name} has no local header`)
    return entry.localHeaderOffset + 30 + view.getUint16(26, true) + view.getUint16(28, true)
  } finally {
    handle.close()
  }
}

export function* readFileRange(path: string, offset: number, length: number, chunkBytes: number): Generator<Bytes> {
  const handle = open(path)
  try {
    let done = 0
    while (done < length) {
      const take = Math.min(chunkBytes, length - done)
      yield readAt(handle, offset + done, take)
      done += take
    }
  } finally {
    handle.close()
  }
}
