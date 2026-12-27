import { yieldToMain } from "../async"
import type { MediaRef, Palette } from "../catalog"
import { mediaKey } from "../media-key"
import { DEFAULT_OUTPUT_ROOT } from "../paths"
import { coverFile, pruneCovers, saveCover, type StoredCover } from "./covers"
import { openIndexStore, type IndexRow } from "./index-store"
import { describeMedia, isMediaFile, readCover, stemOf, type AudioFormat, type LibraryAlbum, type MediaDescription } from "./media-file"
import { folderOf, pruneFolder, removeLyrics, removeMedia } from "./removal"

export type { AudioFormat, LibraryAlbum }

const FRAME_BUDGET_MS = 8

export interface LibraryCover {
  path: string
  palette: Palette | null
}

export interface LibraryTrack extends Readonly<MediaDescription> {
  readonly path: string
  readonly size: number
  readonly modifiedAt: number
  readonly cover: LibraryCover | null
  readonly keys: string[]
}

export interface RemovalFailure {
  path: string
  message: string
}

export type LibraryListener = (tracks: LibraryTrack[]) => void

export interface Library {
  tracks(): LibraryTrack[]
  refresh(): Promise<void>
  record(path: string, media: MediaRef): Promise<void>
  remove(paths: string[]): Promise<RemovalFailure[]>
  subscribe(listener: LibraryListener): () => void
}

export interface LibraryOptions {
  root?: string
  indexDirectory?: string
}

type IndexedMedia = Omit<MediaDescription, "audio"> & Partial<Pick<MediaDescription, "audio">>

interface Entry {
  size: number
  modified: number
  media: IndexedMedia
  cover: StoredCover | null
  requested: string[]
}

function pacer(): () => Promise<void> {
  let started = Date.now()
  return async () => {
    if (Date.now() - started < FRAME_BUDGET_MS) return
    await yieldToMain()
    started = Date.now()
  }
}

function entriesFrom(rows: IndexRow[]): Map<string, Entry> {
  return new Map(rows.map(({ path, size, modified, record }): [string, Entry] => [path, { size, modified, ...JSON.parse(record) }]))
}

function rowOf(path: string, { size, modified, ...record }: Entry): IndexRow {
  return { path, size, modified, record: JSON.stringify(record) }
}

function keysOf({ media, requested }: Entry): string[] {
  if (media.trackId === null) return requested
  const own = mediaKey({ type: media.type === "video" ? "uploaded-video" : "song", id: media.trackId, library: false })
  return [...new Set([own, ...requested])]
}

async function listMedia(root: string): Promise<string[]> {
  if (!FileManager.existsSync(root)) return []
  return (await FileManager.readDirectory(root, true)).filter(isMediaFile)
}

function statOf(path: string): FileStat | null {
  try {
    const stat = FileManager.statSync(path)
    return stat.type.includes("Directory") ? null : stat
  } catch {
    return null
  }
}

export async function openLibrary({ root = DEFAULT_OUTPUT_ROOT, indexDirectory = `${root}/.library` }: LibraryOptions = {}): Promise<Library> {
  const coverDirectory = `${indexDirectory}/covers`
  const store = await openIndexStore(`${indexDirectory}/index.sqlite`)
  let entries = entriesFrom(store.rows)
  const listeners = new Set<LibraryListener>()
  let tail: Promise<unknown> = Promise.resolve()

  const trackOf = ([path, entry]: [string, Entry]): LibraryTrack => ({
    ...entry.media,
    audio: entry.media.audio ?? null,
    path: `${root}/${path}`,
    size: entry.size,
    modifiedAt: entry.modified,
    cover: entry.cover === null ? null : { path: `${coverDirectory}/${entry.cover.file}`, palette: entry.cover.palette },
    keys: keysOf(entry),
  })
  let snapshot: LibraryTrack[] = [...entries].map(trackOf)

  function exclusively<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task)
    tail = result.catch(() => {})
    return result
  }

  const commit = async (next: Map<string, Entry>, changed: string[]): Promise<void> => {
    const dropped = [...entries.keys()].filter(path => !next.has(path))
    if (changed.length === 0 && dropped.length === 0) return
    entries = next
    snapshot = [...entries].map(trackOf)
    for (const listener of [...listeners]) {
      try { listener(snapshot) } catch {}
    }
    pruneCovers(coverDirectory, new Set([...entries.values()].flatMap(({ cover }) => cover === null ? [] : [cover.file])))
    try {
      await store.save(changed.map(path => rowOf(path, next.get(path) as Entry)), dropped)
    } catch {}
  }

  const knownCovers = (): Map<string, StoredCover> =>
    new Map([...entries.values()].flatMap(({ cover }): Array<[string, StoredCover]> => cover === null ? [] : [[cover.file, cover]]))

  const coverFor = (path: string, album: LibraryAlbum | null, known: Map<string, StoredCover>): StoredCover | null => {
    const file = coverFile(album?.key ?? `file:${path}`)
    const existing = known.get(file)
    if (existing !== undefined) return existing
    const bytes = readCover(root, path)
    const saved = bytes === null ? null : saveCover(coverDirectory, file, bytes)
    if (saved !== null) known.set(file, saved)
    return saved
  }

  const inspect = (path: string, known: Map<string, StoredCover>): Entry | null => {
    const stat = statOf(`${root}/${path}`)
    if (stat === null) return null
    const { size, modificationDate: modified } = stat
    const previous = entries.get(path)
    if (previous !== undefined && previous.media.audio !== undefined && previous.size === size && previous.modified === modified) return previous
    const media = describeMedia(root, path)
    const requested = previous !== undefined && previous.media.trackId === media.trackId ? previous.requested : []
    return { size, modified, media, cover: coverFor(path, media.album, known), requested }
  }

  const recordOne = async (absolute: string, media: MediaRef): Promise<void> => {
    if (!absolute.startsWith(`${root}/`)) return
    const path = absolute.slice(root.length + 1)
    const found = inspect(path, knownCovers())
    if (found === null) return
    const requested = [...new Set([...found.requested, mediaKey(media)])]
    if (found === entries.get(path) && requested.length === found.requested.length) return
    await commit(new Map(entries).set(path, { ...found, requested }), [path])
  }

  const scan = async (): Promise<void> => {
    const pace = pacer()
    const next = new Map<string, Entry>()
    const changed: string[] = []
    const known = knownCovers()
    for (const path of await listMedia(root)) {
      await pace()
      const entry = inspect(path, known)
      if (entry === null) continue
      next.set(path, entry)
      if (entry !== entries.get(path)) changed.push(path)
    }
    await commit(next, changed)
  }

  const removeAll = async (paths: string[]): Promise<RemovalFailure[]> => {
    const pace = pacer()
    const next = new Map(entries)
    const failures: RemovalFailure[] = []
    const removed: string[] = []
    const wanted = new Set(paths)
    for (const path of entries.keys()) {
      const absolute = `${root}/${path}`
      if (!wanted.has(absolute)) continue
      await pace()
      try {
        removeMedia(root, path)
        next.delete(path)
        removed.push(path)
      } catch (error) {
        failures.push({ path: absolute, message: error instanceof Error ? error.message : String(error) })
      }
    }
    const remainingStems = new Set([...next.keys()].map(stemOf))
    for (const path of removed) {
      await pace()
      removeLyrics(root, path, remainingStems)
    }
    for (const folder of new Set(removed.map(folderOf))) {
      await pace()
      pruneFolder(root, folder)
    }
    await commit(next, [])
    return failures
  }

  return {
    tracks: () => snapshot,
    refresh: () => exclusively(scan),
    record: (path: string, media: MediaRef) => exclusively(() => recordOne(path, media)),
    remove: (paths: string[]) => exclusively(() => removeAll(paths)),
    subscribe(listener: LibraryListener): () => void {
      listeners.add(listener)
      listener(snapshot)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
