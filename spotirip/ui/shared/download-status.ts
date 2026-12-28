import { useMemo } from "scripting"
import type { QueueEntryInput, QueueItem, QueueStatus } from "../../services/queue"
import { canonicalTrackLink } from "../../services/spotify"

export interface SavedFileRef {
  path: string
  spotifyLink: string
}

export type DownloadStatusLookup = (uri: string) => QueueStatus | null

const keyCache: Map<string, string> = new Map<string, string>()

function linkKey(link: string): string {
  const cached: string | undefined = keyCache.get(link)
  if (cached !== undefined) return cached
  const key: string = canonicalTrackLink(link) || link
  keyCache.set(link, key)
  return key
}

function isActive(status: QueueStatus): boolean {
  return status === "pending" || status === "running"
}

export function createDownloadStatus(queue: QueueItem[], saved: SavedFileRef[]): DownloadStatusLookup {
  const savedLinks: Set<string> = new Set<string>()
  const savedPaths: Set<string> = new Set<string>()
  for (const file of saved) {
    savedPaths.add(file.path)
    if (file.spotifyLink !== "") savedLinks.add(linkKey(file.spotifyLink))
  }
  const latest: Map<string, QueueItem> = new Map<string, QueueItem>()
  for (const item of queue) {
    const links: string[] = [item.link, ...item.links]
    if (item.status === "running") links.push(item.currentLink)
    for (const link of links) {
      const key: string = linkKey(link)
      const known: QueueItem | undefined = latest.get(key)
      if (known !== undefined && isActive(known.status) && !isActive(item.status)) continue
      latest.set(key, item)
    }
  }
  return (uri: string): QueueStatus | null => {
    const key: string = linkKey(uri)
    const item: QueueItem | undefined = latest.get(key)
    if (item !== undefined && isActive(item.status)) return item.status
    if (savedLinks.has(key)) return "done"
    if (item === undefined) return null
    if (item.status === "failed") return "failed"
    const finished: boolean = item.status === "done" || item.status === "skipped"
    return finished && item.paths.some((path: string): boolean => savedPaths.has(path)) ? "done" : null
  }
}

export function combinedDownloadStatus(statuses: Array<QueueStatus | null>): QueueStatus | null {
  if (statuses.length === 0 || statuses.includes(null)) return null
  for (const status of ["running", "pending", "failed"] as const) {
    if (statuses.includes(status)) return status
  }
  return "done"
}

export function withoutActiveEntries(
  inputs: Array<string | QueueEntryInput>,
  queue: QueueItem[],
): Array<string | QueueEntryInput> {
  const taken: Set<string> = new Set<string>()
  for (const item of queue) if (isActive(item.status)) taken.add(linkKey(item.link))
  return inputs.filter((input: string | QueueEntryInput): boolean => {
    const key: string = linkKey((typeof input === "string" ? input : input.link).trim())
    if (taken.has(key)) return false
    taken.add(key)
    return true
  })
}

export function useDownloadStatus(queue: QueueItem[], saved: SavedFileRef[]): DownloadStatusLookup {
  return useMemo<DownloadStatusLookup>(() => createDownloadStatus(queue, saved), [queue, saved])
}
