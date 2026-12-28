import type { Bytes } from "../spotify"

const CHUNK_SIZE: number = 1024 * 1024
const TEMP_SUFFIX: string = ".tmp"
const BACKUP_SUFFIX: string = ".old"

export function removeIfExists(path: string): void {
  if (FileManager.existsSync(path)) FileManager.removeSync(path)
}

export function tempPathFor(path: string): string {
  return path + TEMP_SUFFIX
}

function writeChunks(file: FileEntity, bytes: Bytes): void {
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    const chunk: Bytes = bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK_SIZE))
    const data = Data.fromUint8Array(chunk)
    if (data === null) throw new Error("download: Data conversion failed")
    file.write(data)
  }
}

export function writeBytes(path: string, bytes: Bytes): void {
  removeIfExists(path)
  const file = FileEntity.openNewForWriting(path)
  try {
    writeChunks(file, bytes)
  } finally {
    file.close()
  }
}

export function commitTemp(tempPath: string, path: string): void {
  if (!FileManager.existsSync(path)) {
    FileManager.renameSync(tempPath, path)
    return
  }
  const backup: string = path + BACKUP_SUFFIX
  removeIfExists(backup)
  FileManager.renameSync(path, backup)
  try {
    FileManager.renameSync(tempPath, path)
  } catch (error) {
    if (!FileManager.existsSync(path) && FileManager.existsSync(backup)) FileManager.renameSync(backup, path)
    throw error
  }
  removeIfExists(backup)
}

export function writeAtomic(path: string, bytes: Bytes): void {
  const temp: string = tempPathFor(path)
  try {
    writeBytes(temp, bytes)
    commitTemp(temp, path)
  } catch (error) {
    removeIfExists(temp)
    throw error
  }
}

export function appendBytes(path: string, bytes: Bytes): void {
  const file = FileEntity.openForMode(path, "a")
  try {
    writeChunks(file, bytes)
  } finally {
    file.close()
  }
}

export function readHeader(path: string, length: number): Bytes {
  const file = FileEntity.openForReading(path)
  try {
    const data = file.read(length)
    const bytes = data.toUint8Array()
    if (bytes === null) throw new Error("download: short header read")
    return new Uint8Array(bytes)
  } finally {
    file.close()
  }
}
