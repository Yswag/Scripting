import type { AbortSignal } from "scripting"
import type { Bytes } from "./bytes"

const COPY_CHUNK = 1024 * 1024

export function removeIfPresent(path: string): void {
  try {
    if (FileManager.existsSync(path)) FileManager.removeSync(path)
  } catch {}
}

export function fileSize(path: string): number {
  return FileManager.statSync(path).size
}

export function closeQuietly(file: FileEntity | null): void {
  try { file?.close() } catch {}
}

export function swapFile(tempPath: string, path: string): void {
  if (!FileManager.existsSync(path)) {
    FileManager.renameSync(tempPath, path)
    return
  }
  const backup: string = path + ".old"
  removeIfPresent(backup)
  FileManager.renameSync(path, backup)
  try {
    FileManager.renameSync(tempPath, path)
  } catch (error) {
    if (!FileManager.existsSync(path) && FileManager.existsSync(backup)) FileManager.renameSync(backup, path)
    throw error
  }
  removeIfPresent(backup)
}

export function toData(bytes: Bytes): Data {
  const data = Data.fromUint8Array(bytes)
  if (data === null) throw new Error("mp4: could not wrap bytes for writing")
  return data
}

export function readAt(file: FileEntity, offset: number, size: number): Bytes {
  if (size === 0) return new Uint8Array(0)
  if (!file.seek(offset)) throw new Error("mp4: seek failed")
  const bytes = file.read(size).toUint8Array()
  if (bytes === null || bytes.length !== size) throw new Error("mp4: short read")
  return bytes
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted !== true) return
  const error = new Error("mp4: aborted")
  error.name = "AbortError"
  throw error
}

export function copyRange(source: FileEntity, target: FileEntity, offset: number, length: number, signal?: AbortSignal): void {
  if (length === 0) return
  if (!source.seek(offset)) throw new Error("mp4: seek failed")
  let copied = 0
  while (copied < length) {
    throwIfAborted(signal)
    const chunk = source.read(Math.min(COPY_CHUNK, length - copied))
    if (chunk.size === 0) throw new Error("mp4: source ended early")
    target.write(chunk)
    copied += chunk.size
  }
}
