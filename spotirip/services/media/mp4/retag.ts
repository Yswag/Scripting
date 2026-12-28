import type { AbortSignal } from "scripting"
import { writeBe32, writeBe64, type Bytes } from "./bytes"
import { closeQuietly, copyRange, fileSize, readAt, removeIfPresent, swapFile, toData } from "./files"
import { MP4_MALFORMED, MP4_UNSUPPORTED, readBoxes, u32At, u64At, type Mp4Box } from "./boxes"
import { scanBoxes } from "./file-boxes"
import { applyTags, type Mp4Tags } from "./tags"

function children(moov: Bytes, parent: Mp4Box): Mp4Box[] {
  return readBoxes(moov, parent.data, parent.end)
}

function shiftChunkOffsets(moov: Uint8Array, threshold: number, delta: number): void {
  const root = readBoxes(moov, 0, moov.length)[0]
  for (const trak of children(moov, root).filter(box => box.kind === "trak")) {
    const mdia = children(moov, trak).find(box => box.kind === "mdia")
    const minf = mdia && children(moov, mdia).find(box => box.kind === "minf")
    const stbl = minf && children(moov, minf).find(box => box.kind === "stbl")
    if (stbl === undefined) continue
    for (const table of children(moov, stbl)) {
      if (table.kind !== "stco" && table.kind !== "co64") continue
      const count = u32At(moov, table.data + 4)
      const width = table.kind === "stco" ? 4 : 8
      if (table.data + 8 + count * width > table.end) throw new Error(MP4_MALFORMED)
      for (let index = 0; index < count; index += 1) {
        const at = table.data + 8 + index * width
        const offset = width === 4 ? u32At(moov, at) : u64At(moov, at)
        if (offset < threshold) continue
        const shifted = offset + delta
        if (width === 4) {
          if (shifted > 0xffffffff) throw new Error(MP4_UNSUPPORTED)
          writeBe32(moov, at, shifted)
        } else {
          writeBe64(moov, at, shifted)
        }
      }
    }
  }
}

export function retagMp4File(path: string, tags: Mp4Tags, signal?: AbortSignal): void {
  const temporary = `${path}.tag`
  let source: FileEntity | null = null
  let target: FileEntity | null = null
  try {
    source = FileEntity.openForReading(path)
    const size = fileSize(path)
    const top = scanBoxes(source, 0, size)
    const moovs = top.filter(box => box.kind === "moov")
    if (moovs.length !== 1) throw new Error("mp4: expected exactly one moov box")
    if (top.some(box => box.kind === "moof")) throw new Error("mp4: fragmented files are not supported for tagging")
    const moov = moovs[0]
    const updated = applyTags(readAt(source, moov.start, moov.end - moov.start), tags, { merge: true }) as Uint8Array
    const delta = updated.length - (moov.end - moov.start)
    if (delta !== 0) shiftChunkOffsets(updated, moov.end, delta)
    removeIfPresent(temporary)
    target = FileEntity.openNewForWriting(temporary)
    for (const box of top) {
      if (signal?.aborted === true) {
        const error = new Error("mp4: aborted")
        error.name = "AbortError"
        throw error
      }
      if (box === moov) target.write(toData(updated))
      else copyRange(source, target, box.start, box.end - box.start, signal)
    }
    closeQuietly(source)
    source = null
    closeQuietly(target)
    target = null
    swapFile(temporary, path)
  } catch (error) {
    closeQuietly(source)
    closeQuietly(target)
    removeIfPresent(temporary)
    throw error
  }
}
