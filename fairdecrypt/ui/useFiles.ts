import { useObservable } from "scripting"
import type { IpaFile } from "./store"

export type FileEntry = IpaFile & { id: string }

export interface FileList {
  items: Observable<FileEntry[]>
  files: FileEntry[]
  refresh: () => void
  animateRefresh: () => void
}

function entries(files: IpaFile[]): FileEntry[] {
  return files.map(file => ({ ...file, id: file.path }))
}

function sameEntries(left: FileEntry[], right: FileEntry[]): boolean {
  if (left.length !== right.length) return false
  return left.every((entry, index) => {
    const other = right[index]
    return (
      entry.id === other.id &&
      entry.path === other.path &&
      entry.bytes === other.bytes &&
      entry.modified === other.modified
    )
  })
}

export function useFiles(list: () => IpaFile[]): FileList {
  const items = useObservable<FileEntry[]>(entries(list()))

  function refresh(): void {
    const next = entries(list())
    if (!sameEntries(items.value, next)) items.setValue(next)
  }

  function animateRefresh(): void {
    const next = entries(list())
    void withAnimation(() => items.setValue(next))
  }

  return { items, files: items.value, refresh, animateRefresh }
}
