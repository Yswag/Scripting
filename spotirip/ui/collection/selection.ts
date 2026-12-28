import { useEffect, useObservable, useRef } from "scripting"
import type { SearchItem } from "../../services/spotify"
import type { DownloadStatusLookup } from "../shared/download-status"
import { isDownloadable, type RowSelection } from "../shared/ui"

const SELECTION_ANIMATION: Animation = Animation.smooth({ duration: 0.35 })

export interface TrackFocus {
  uri: string
  name: string
  number: number
}

export interface TrackSelection {
  active: boolean
  available: boolean
  allSelected: boolean
  chosen: SearchItem[]
  begin: () => void
  finish: () => void
  toggleAll: () => void
  rowOf: (item: SearchItem) => RowSelection | undefined
}

export function selectableTracks(tracks: SearchItem[], statusOf: DownloadStatusLookup): SearchItem[] {
  const seen: Set<string> = new Set<string>()
  return tracks.filter((item: SearchItem): boolean => {
    if (seen.has(item.uri) || !isDownloadable(statusOf(item.uri))) return false
    seen.add(item.uri)
    return true
  })
}

export function focusIndex(tracks: SearchItem[], focus: TrackFocus | undefined): number {
  if (focus === undefined) return -1
  const exact: number = tracks.findIndex((item: SearchItem): boolean => item.uri === focus.uri)
  if (exact >= 0) return exact
  if (tracks[focus.number - 1]?.name === focus.name) return focus.number - 1
  return tracks.findIndex((item: SearchItem): boolean => item.name === focus.name)
}

export function trackRowKey(item: SearchItem, index: number): string {
  return item.uri + "-" + String(index)
}

export function useTrackSelection(
  tracks: SearchItem[],
  statusOf: DownloadStatusLookup,
  focus?: TrackFocus,
): TrackSelection {
  const selection = useObservable<ReadonlySet<string> | null>(null)
  const selected: ReadonlySet<string> | null = selection.value
  const focusHandled = useRef<boolean>(false)
  const selectable: SearchItem[] = selectableTracks(tracks, statusOf)
  const chosen: SearchItem[] = selectable.filter((item: SearchItem): boolean => selected?.has(item.uri) === true)
  const allSelected: boolean = selectable.length > 0 && chosen.length === selectable.length

  useEffect(() => {
    if (tracks.length === 0 || focusHandled.current === true) return
    focusHandled.current = true
    const item: SearchItem | undefined = tracks[focusIndex(tracks, focus)]
    if (item !== undefined && isDownloadable(statusOf(item.uri))) selection.setValue(new Set<string>([item.uri]))
  }, [tracks.length])

  const change = (next: (current: ReadonlySet<string> | null) => ReadonlySet<string> | null): void => {
    void withAnimation(SELECTION_ANIMATION, (): void => { selection.setValue(next(selection.value)) })
  }

  const toggle = (uri: string): void => change((current: ReadonlySet<string> | null): ReadonlySet<string> => {
    const next: Set<string> = new Set<string>(current ?? [])
    if (!next.delete(uri)) next.add(uri)
    return next
  })

  return {
    active: selected !== null,
    available: selectable.length > 0,
    allSelected,
    chosen,
    begin: (): void => change((): ReadonlySet<string> => new Set<string>()),
    finish: (): void => change((): null => null),
    toggleAll: (): void => {
      const uris: string[] = allSelected ? [] : selectable.map((item: SearchItem): string => item.uri)
      change((): ReadonlySet<string> => new Set<string>(uris))
    },
    rowOf: (item: SearchItem): RowSelection | undefined => {
      if (selected === null || !isDownloadable(statusOf(item.uri))) return undefined
      return { selected: selected.has(item.uri), onToggle: (): void => toggle(item.uri) }
    },
  }
}
