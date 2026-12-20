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

export function useFiles(list: () => IpaFile[]): FileList {
  const items = useObservable<FileEntry[]>(entries(list()))

  function refresh(): void {
    items.setValue(entries(list()))
  }

  function animateRefresh(): void {
    const next = entries(list())
    void withAnimation(() => items.setValue(next))
  }

  return { items, files: items.value, refresh, animateRefresh }
}
