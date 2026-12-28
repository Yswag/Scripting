import { canonicalTrackLink } from "../../services/spotify"
import type { QueueItem } from "../../services/queue"

export interface QueueGroupItem {
  kind: "group"
  key: string
  groupKey: string
  title: string
  subtitle: string
  imageUrl: string
  items: QueueItem[]
  activeItems: QueueItem[]
  doneCount: number
  pendingCount: number
  failedCount: number
  cancelledCount: number
  running: boolean
  settled: boolean
  progress: number
}

export interface QueueSingleItem {
  kind: "single"
  key: string
  item: QueueItem
  running: boolean
  settled: boolean
}

export type DownloadQueueGroup = QueueGroupItem | QueueSingleItem

type GroupRank = 0 | 1 | 2 | 3

export function itemProgress(item: QueueItem): number {
  if (item.status === "done" || item.status === "skipped") return 1
  if (item.status !== "running") return 0
  if (item.stage === "wait") return 0.02
  if (item.stage === "start" || item.stage === "metadata") return 0.05
  if (item.stage === "license") return 0.1
  if (item.stage === "derive") return 0.15
  if (item.stage === "download") {
    return item.total > 0 ? 0.15 + 0.7 * Math.min(1, item.done / item.total) : 0.2
  }
  if (item.stage === "decrypt") {
    return item.total > 0 ? 0.85 + 0.12 * Math.min(1, item.done / item.total) : 0.88
  }
  if (item.stage === "tags") return 0.98
  return 0.05
}

function isRunningStatus(item: QueueItem): boolean {
  return item.status === "running" || item.status === "pending"
}

function isSettledStatus(item: QueueItem): boolean {
  return item.status === "done" || item.status === "skipped"
}

function groupRank(items: QueueItem[]): GroupRank {
  if (items.some((item: QueueItem): boolean => item.status === "running")) return 0
  if (items.some((item: QueueItem): boolean => item.status === "pending")) return 1
  if (items.some((item: QueueItem): boolean => item.status === "failed" || item.status === "cancelled")) return 2
  return 3
}

function dedupeGroupedItems(items: QueueItem[]): QueueItem[] {
  const latestBySlot: Map<string, string> = new Map<string, string>()
  for (const item of items) {
    if (item.groupKey === "") continue
    const normalized: string = canonicalTrackLink(item.link) || item.link
    latestBySlot.set(item.groupKey + "\0" + normalized, item.id)
  }
  return items.filter((item: QueueItem): boolean => {
    if (item.groupKey === "") return true
    const normalized: string = canonicalTrackLink(item.link) || item.link
    return latestBySlot.get(item.groupKey + "\0" + normalized) === item.id
  })
}

export function groupQueueItems(allItems: QueueItem[]): DownloadQueueGroup[] {
  const filtered: QueueItem[] = dedupeGroupedItems(allItems)
  const buckets: Map<string, { items: QueueItem[]; first: number; last: number }> = new Map()
  filtered.forEach((item: QueueItem, position: number): void => {
    const key: string = item.groupKey !== "" ? "group:" + item.groupKey : "item:" + item.id
    const bucket = buckets.get(key)
    if (bucket === undefined) {
      buckets.set(key, { items: [item], first: position, last: position })
      return
    }
    bucket.items.push(item)
    bucket.last = position
  })

  const placed: Array<{ group: DownloadQueueGroup; rank: GroupRank; first: number; last: number }> = []
  for (const [key, bucket] of buckets) {
    const members: QueueItem[] = bucket.items
    const rank: GroupRank = groupRank(members)
    if (members.length === 1) {
      const only: QueueItem = members[0]
      placed.push({
        group: {
          kind: "single",
          key: only.id,
          item: only,
          running: isRunningStatus(only),
          settled: isSettledStatus(only),
        },
        rank,
        first: bucket.first,
        last: bucket.last,
      })
      continue
    }
    const first: QueueItem = members[0]
    const activeItems: QueueItem[] = members.filter((item: QueueItem): boolean => item.status === "running")
    const doneCount: number = members.filter(isSettledStatus).length
    const pendingCount: number = members.filter((item: QueueItem): boolean => item.status === "pending").length
    const failedCount: number = members.filter((item: QueueItem): boolean => item.status === "failed").length
    const cancelledCount: number = members.filter((item: QueueItem): boolean => item.status === "cancelled").length
    const running: boolean = activeItems.length > 0 || pendingCount > 0
    const settled: boolean = doneCount === members.length
    const totalProgress: number = members.reduce((sum: number, item: QueueItem): number => sum + itemProgress(item), 0)
    const imageUrl: string = first.groupImageUrl !== ""
      ? first.groupImageUrl
      : (members.find((item: QueueItem): boolean => item.imageUrl !== "")?.imageUrl ?? "")
    placed.push({
      group: {
        kind: "group",
        key,
        groupKey: first.groupKey,
        title: first.groupTitle !== "" ? first.groupTitle : first.title,
        subtitle: first.groupSubtitle !== "" ? first.groupSubtitle : first.subtitle,
        imageUrl,
        items: members,
        activeItems,
        doneCount,
        pendingCount,
        failedCount,
        cancelledCount,
        running,
        settled,
        progress: members.length > 0 ? totalProgress / members.length : 0,
      },
      rank,
      first: bucket.first,
      last: bucket.last,
    })
  }

  placed.sort((left, right): number => {
    if (left.rank !== right.rank) return left.rank - right.rank
    if (left.rank === 3) return right.last - left.last
    return left.first - right.first
  })
  return placed.map((entry): DownloadQueueGroup => entry.group)
}

export function activeQueueTracking(groups: DownloadQueueGroup[]): { paths: Set<string>; links: Set<string> } {
  const paths: Set<string> = new Set<string>()
  const links: Set<string> = new Set<string>()
  for (const group of groups) {
    if (!group.running) continue
    const items: QueueItem[] = group.kind === "group" ? group.items : [group.item]
    for (const item of items) {
      for (const path of item.paths) paths.add(path)
      const normalized: string = canonicalTrackLink(item.link)
      if (normalized !== "") links.add(normalized)
    }
  }
  return { paths, links }
}
