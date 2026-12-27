import type { Artwork } from "../../services/catalog"
import type { LibraryTrack } from "../../services/library"
import { mediaKeys } from "../../services/media-key"
import type { QueueItem } from "../../services/queue"
import type { SavedOrder } from "../../services/settings"
import { isRunningStage } from "../shared/downloads"
import { stageOf } from "../shared/queue"
import { groupDownloads, type AlbumGroup, type DownloadGroup } from "./groups"
import { groupSaved, matcher, type SavedGroup } from "./saved"
import { markOf, type Selection, type SelectionMark } from "./selection"
import { noteOf } from "./status"

export type DownloadListRow =
  | { id: string; kind: "album"; group: AlbumGroup; expanded: boolean }
  | { id: string; kind: "track"; item: QueueItem; artwork: Artwork | null }
  | { id: string; kind: "single"; item: QueueItem }
  | { id: string; kind: "saved-group"; group: SavedGroup; expanded: boolean; note: string | null; mark: SelectionMark | null }
  | { id: string; kind: "saved-track"; group: SavedGroup; track: LibraryTrack; note: string | null; mark: SelectionMark | null }

export interface DownloadListInput {
  items: QueueItem[]
  tracks: LibraryTrack[] | null
  expanded: ReadonlySet<string>
  order: SavedOrder
  query: string
  selection: Selection | null
}

function itemsOf(group: DownloadGroup): QueueItem[] {
  return group.kind === "album" ? group.items : [group.item]
}

function unsettledGroups(items: QueueItem[]): DownloadGroup[] {
  const kept = new Set(groupDownloads(items).flatMap(group => {
    const members = itemsOf(group)
    return isRunningStage(group.stage) ? members : members.filter(item => stageOf(item) !== "done")
  }))
  return groupDownloads(items.filter(item => kept.has(item)))
}

function albumRows(group: AlbumGroup, expanded: boolean): DownloadListRow[] {
  const track = (item: QueueItem, key: string): DownloadListRow => ({ id: `${group.key}:${key}`, kind: "track", item, artwork: group.artwork })
  const header: DownloadListRow = { id: group.key, kind: "album", group, expanded }
  if (expanded) return [header, ...group.items.map(item => track(item, item.id))]
  const active = group.items.filter(item => stageOf(item) === "active")
  const failed = group.items.filter(item => stageOf(item) === "failed")
  return [header, ...active.map((item, slot) => track(item, `active-${slot}`)), ...failed.map(item => track(item, item.id))]
}

function queueRows(groups: DownloadGroup[], expanded: ReadonlySet<string>): DownloadListRow[] {
  return groups.flatMap((group): DownloadListRow[] => group.kind === "album"
    ? albumRows(group, expanded.has(group.key))
    : [{ id: group.key, kind: "single", item: group.item }])
}

function savedNotes(items: QueueItem[]): Map<string, string> {
  return new Map(items.flatMap((item): Array<[string, string]> => {
    const note = item.status === "done" ? noteOf(item) : null
    return note === null || item.path === null ? [] : [[item.path, note]]
  }))
}

function savedRows(groups: SavedGroup[], expanded: ReadonlySet<string>, notes: Map<string, string>, selection: Selection | null): DownloadListRow[] {
  const mark = (tracks: LibraryTrack[]): SelectionMark | null => selection === null ? null : markOf(tracks, selection)
  return groups.flatMap((group): DownloadListRow[] => {
    const id = `saved:${group.key}`
    const alone = group.tracks.length === 1
    const open = !alone && expanded.has(id)
    const header: DownloadListRow = { id, kind: "saved-group", group, expanded: open, note: alone ? notes.get(group.tracks[0].path) ?? null : null, mark: mark(group.tracks) }
    if (!open) return [header]
    return [header, ...group.tracks.map((track): DownloadListRow => ({ id: `${id}:${track.path}`, kind: "saved-track", group, track, note: notes.get(track.path) ?? null, mark: mark([track]) }))]
  })
}

export function rowsOf({ items, tracks, expanded, order, query, selection }: DownloadListInput): DownloadListRow[] {
  const matches = matcher(query)
  const wanted = items.filter(({ media }) => matches(media.title, media.artist, media.album?.title))
  if (tracks === null) return queueRows(groupDownloads(wanted), expanded)
  const groups = unsettledGroups(wanted)
  const moving = new Set(groups.filter(group => isRunningStage(group.stage)).flatMap(itemsOf).flatMap(item => mediaKeys(item.media)))
  const settled = tracks.filter(track => !track.keys.some(key => moving.has(key)) && matches(track.title, track.artist, track.album?.title, track.album?.artist))
  return [
    ...(selection === null ? queueRows(groups, expanded) : []),
    ...savedRows(groupSaved(settled, order), expanded, savedNotes(items), selection),
  ]
}

export function savedTracksIn(rows: DownloadListRow[]): LibraryTrack[] {
  return rows.flatMap(row => row.kind === "saved-group" ? row.group.tracks : [])
}
