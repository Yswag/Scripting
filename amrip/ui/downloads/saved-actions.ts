import type { LibraryTrack } from "../../services/library"
import type { AppController } from "../app/controller"
import { strings } from "../i18n"
import { explainError } from "../shared/errors"
import type { OpenRoute } from "../shared/route"
import { mediaOf, type SavedGroup } from "./saved"

async function reporting(run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch (error) {
    await Dialog.alert({ message: explainError(error), buttonLabel: strings().common.close })
  }
}

export function playSaved(track: LibraryTrack): Promise<void> {
  return reporting(() => QuickLook.previewURLs([track.path]))
}

export function shareSaved(tracks: LibraryTrack[]): Promise<void> {
  return reporting(() => ShareSheet.present(tracks.map(track => track.path)))
}

export function canRedownload(tracks: LibraryTrack[]): boolean {
  return tracks.some(track => track.trackId !== null)
}

export function redownload(app: AppController, tracks: LibraryTrack[]): void {
  app.download(tracks.map(mediaOf).filter(media => media !== null), { overwrite: true })
}

export function openSavedAlbum(app: AppController, group: SavedGroup, focus: string | null, open: OpenRoute): Promise<void> {
  return reporting(async () => {
    const { albumId, artwork, tracks: [first] } = group
    if (albumId === null) return
    const storefront = await (await app.engine()).catalog.accountRegion()
    open({
      kind: "collection",
      ref: { type: "album", id: albumId, library: false, storefront, title: first.album?.title ?? group.title, artist: first.album?.artist ?? group.artist, artwork },
      focus: focus ?? undefined,
    })
  })
}

export async function removeSaved(app: AppController, message: string, tracks: LibraryTrack[], confirmed: () => void = () => {}): Promise<void> {
  await reporting(async () => {
    const t = strings()
    const agreed = await Dialog.confirm({ message, confirmLabel: t.downloads.delete, cancelLabel: t.common.cancel })
    if (agreed !== true) return
    confirmed()
    const failures = await (await app.library()).remove(tracks.map(track => track.path))
    if (failures.length > 0) await Dialog.alert({ message: t.downloads.deleteFailed(failures.length), buttonLabel: t.common.close })
  })
}
