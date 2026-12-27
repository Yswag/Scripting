import { removeIfPresent } from "../files"
import { LYRICS_EXTENSIONS } from "../lyrics"
import { stemOf } from "./media-file"

export function removeMedia(root: string, path: string): void {
  const absolute = `${root}/${path}`
  if (FileManager.existsSync(absolute)) FileManager.removeSync(absolute)
}

export function removeLyrics(root: string, path: string, remainingStems: ReadonlySet<string>): void {
  const stem = stemOf(path)
  if (remainingStems.has(stem)) return
  for (const extension of LYRICS_EXTENSIONS) removeIfPresent(`${root}/${stem}${extension}`)
}

export function folderOf(path: string): string {
  return path.split("/").slice(0, -1).join("/")
}

export function pruneFolder(root: string, path: string): void {
  const folders = path === "" ? [] : path.split("/")
  while (folders.length > 0) {
    const folder = `${root}/${folders.join("/")}`
    if (FileManager.existsSync(folder)) {
      if (FileManager.readDirectorySync(folder).length > 0) return
      removeIfPresent(folder)
    }
    folders.pop()
  }
}
