import type { AbortSignal } from "scripting"
import { throwIfAborted } from "./async"
import type { Bytes } from "./encoding"

export const COPY_CHUNK = 1024 * 1024

export function removeIfPresent(path: string): void {
  try {
    if (FileManager.existsSync(path)) FileManager.removeSync(path)
  } catch {}
}

export function fileSize(path: string): number {
  return FileManager.statSync(path).size
}

export function ensureParent(path: string): void {
  const parent = path.slice(0, path.lastIndexOf("/"))
  if (parent !== "" && !FileManager.existsSync(parent)) FileManager.createDirectorySync(parent, true)
}

export function closeQuietly(file: FileEntity | null): void {
  try { file?.close() } catch {}
}

export function toData(bytes: Bytes): Data {
  const data = Data.fromUint8Array(bytes)
  if (data === null) throw new Error("files: could not wrap bytes for writing")
  return data
}

export function readAt(file: FileEntity, offset: number, size: number): Bytes {
  if (size === 0) return new Uint8Array(0)
  if (!file.seek(offset)) throw new Error("files: seek failed")
  const bytes = file.read(size).toUint8Array()
  if (bytes === null || bytes.length !== size) throw new Error("files: short read")
  return bytes
}

export function copyRange(source: FileEntity, target: FileEntity, offset: number, length: number, signal?: AbortSignal, onCopied?: (copied: number) => void): void {
  if (length === 0) return
  if (!source.seek(offset)) throw new Error("files: seek failed")
  let copied = 0
  while (copied < length) {
    throwIfAborted(signal)
    const chunk = source.read(Math.min(COPY_CHUNK, length - copied))
    if (chunk.size === 0) throw new Error("files: source ended early")
    target.write(chunk)
    copied += chunk.size
    onCopied?.(copied)
  }
}
