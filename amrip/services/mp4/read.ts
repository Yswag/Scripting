import { closeQuietly, fileSize, readAt } from "../files"
import type { Mp4Box } from "./boxes"
import { scanBoxes } from "./file-boxes"
import { decodeItem, type Mp4Tags } from "./tags"

const ITEM_LIST: Array<[string, number]> = [["moov", 0], ["udta", 0], ["meta", 0], ["ilst", 4]]

function itemsOf(file: FileEntity, size: number): Mp4Box[] {
  let start = 0
  let end = size
  for (const [kind, skip] of ITEM_LIST) {
    const found = scanBoxes(file, start + skip, end).find(box => box.kind === kind)
    if (found === undefined) return []
    start = found.data
    end = found.end
  }
  return scanBoxes(file, start, end)
}

export function readMp4Tags(path: string, options: { cover?: boolean } = {}): Mp4Tags {
  let file: FileEntity | null = null
  try {
    const source = FileEntity.openForReading(path)
    file = source
    const tags: Mp4Tags = {}
    for (const item of itemsOf(source, fileSize(path))) {
      if (item.kind === "covr" && options.cover !== true) continue
      Object.assign(tags, decodeItem(readAt(source, item.start, item.end - item.start)))
    }
    return tags
  } finally {
    closeQuietly(file)
  }
}

export function readTitleId(path: string): number | null {
  try {
    return readMp4Tags(path).titleId ?? null
  } catch {
    return null
  }
}
