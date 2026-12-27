import type { LibraryTrack } from "../../services/library"

export type Selection = ReadonlySet<string>

export type SelectionMark = "all" | "some" | "none"

export function markOf(tracks: LibraryTrack[], selection: Selection): SelectionMark {
  const chosen = tracks.filter(track => selection.has(track.path)).length
  if (chosen === 0) return "none"
  return chosen === tracks.length ? "all" : "some"
}

export function toggled(selection: Selection, tracks: LibraryTrack[]): Selection {
  const next = new Set(selection)
  const clearing = markOf(tracks, selection) === "all"
  for (const { path } of tracks) {
    if (clearing) next.delete(path)
    else next.add(path)
  }
  return next
}
