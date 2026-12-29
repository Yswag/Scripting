import type { MediaRef } from "../catalog"
import { openLibrary, type Library, type LibraryListener, type LibraryOptions, type LibraryTrack } from "../library"

export interface Shelf extends Library {
  move(folder: LibraryOptions | null): Promise<void>
}

export function createShelf(): Shelf {
  const opened = new Map<string, Promise<Library>>()
  const listeners = new Set<LibraryListener>()
  let current: Library | null = null
  let detach: (() => void) | null = null
  let snapshot: LibraryTrack[] = []
  let settled: Promise<void> = Promise.resolve()

  const publish = (tracks: LibraryTrack[]): void => {
    snapshot = tracks
    for (const listener of [...listeners]) {
      try { listener(snapshot) } catch {}
    }
  }

  const show = (library: Library | null): void => {
    if (library === current) return
    detach?.()
    current = library
    detach = library?.subscribe(publish) ?? null
    if (library === null) publish([])
  }

  const openOnce = (folder: LibraryOptions): Promise<Library> => {
    const key = JSON.stringify([folder.root, folder.indexDirectory])
    const existing = opened.get(key)
    if (existing !== undefined) return existing
    const opening = openLibrary(folder)
    opened.set(key, opening)
    opening.catch(() => opened.delete(key))
    return opening
  }

  const switchTo = async (folder: LibraryOptions | null): Promise<void> => {
    try {
      show(folder === null ? null : await openOnce(folder))
    } catch (error) {
      show(null)
      throw error
    }
  }

  return {
    tracks: () => snapshot,

    move(folder: LibraryOptions | null): Promise<void> {
      const moving = settled.then(() => switchTo(folder))
      settled = moving.catch(() => {})
      return moving
    },

    async refresh(): Promise<void> {
      await settled
      await current?.refresh()
    },

    async record(path: string, media: MediaRef): Promise<void> {
      await settled
      await Promise.all([...opened.values()].map(async library => (await library).record(path, media)))
    },

    async remove(paths: string[]) {
      await settled
      return await current?.remove(paths) ?? []
    },

    subscribe(listener: LibraryListener): () => void {
      listeners.add(listener)
      listener(snapshot)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
