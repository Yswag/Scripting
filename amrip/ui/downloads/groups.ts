import type { Artwork } from "../../services/catalog"
import { mediaKey } from "../../services/media-key"
import type { QueueItem } from "../../services/queue"
import { stageOf, type Stage } from "../shared/queue"

export interface AlbumGroup {
  kind: "album"
  key: string
  title: string
  artist: string | null
  artwork: Artwork | null
  items: QueueItem[]
  stage: Stage
}

export interface SingleGroup {
  kind: "single"
  key: string
  item: QueueItem
  stage: Stage
}

export type DownloadGroup = AlbumGroup | SingleGroup

interface Placed {
  group: DownloadGroup
  first: number
  last: number
}

const RANK: Stage[] = ["active", "waiting", "failed", "cancelled", "done"]

function latestOnly(items: QueueItem[]): QueueItem[] {
  const latest = new Map(items.map(item => [mediaKey(item.media), item.id]))
  return items.filter(item => latest.get(mediaKey(item.media)) === item.id)
}

function groupStage(items: QueueItem[]): Stage {
  const stages = new Set(items.map(stageOf))
  return RANK.find(stage => stages.has(stage)) ?? "done"
}

function commonArtist(items: QueueItem[]): string | null {
  const counts = new Map<string, number>()
  for (const { media } of items) if (media.artist !== null) counts.set(media.artist, (counts.get(media.artist) ?? 0) + 1)
  let common: string | null = null
  for (const [artist, count] of counts) if (common === null || count > (counts.get(common) ?? 0)) common = artist
  return common
}

function groupOf(key: string, items: QueueItem[]): DownloadGroup {
  const [first] = items
  if (items.length === 1) return { kind: "single", key: first.id, item: first, stage: stageOf(first) }
  return {
    kind: "album",
    key,
    title: first.media.album?.title ?? first.media.title,
    artist: commonArtist(items),
    artwork: first.media.artwork,
    items,
    stage: groupStage(items),
  }
}

export function groupDownloads(all: QueueItem[]): DownloadGroup[] {
  const buckets = new Map<string, { items: QueueItem[]; first: number; last: number }>()
  latestOnly(all).forEach((item, position) => {
    const album = item.media.album
    const key = album === null || album.title === "" ? `item:${item.id}` : `album:${album.id}`
    const bucket = buckets.get(key)
    if (bucket === undefined) {
      buckets.set(key, { items: [item], first: position, last: position })
      return
    }
    bucket.items.push(item)
    bucket.last = position
  })
  return [...buckets]
    .map(([key, bucket]): Placed => ({ group: groupOf(key, bucket.items), first: bucket.first, last: bucket.last }))
    .sort((left, right) => {
      const rank = RANK.indexOf(left.group.stage) - RANK.indexOf(right.group.stage)
      if (rank !== 0) return rank
      return left.group.stage === "done" ? right.last - left.last : left.first - right.first
    })
    .map(placed => placed.group)
}
