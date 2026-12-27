import { readAt } from "../files"
import { MP4_MALFORMED, boxKind, u32At, u64At, type Mp4Box } from "./boxes"

export function scanBoxes(file: FileEntity, start: number, end: number): Mp4Box[] {
  const boxes: Mp4Box[] = []
  let at = start
  while (at < end) {
    if (at + 8 > end) throw new Error(MP4_MALFORMED)
    const header = readAt(file, at, Math.min(16, end - at))
    const small = u32At(header, 0)
    let headerSize = 8
    let length = small
    if (small === 1) {
      headerSize = 16
      length = u64At(header, 8)
    } else if (small === 0) {
      length = end - at
    }
    if (length < headerSize || at + length > end) throw new Error(MP4_MALFORMED)
    boxes.push({ kind: boxKind(header, 4), start: at, data: at + headerSize, end: at + length })
    at += length
  }
  return boxes
}
