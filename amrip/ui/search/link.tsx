import { LazyVStack, useEffect } from "scripting"
import type { BrowseItem, Resolved } from "../../services/catalog"
import type { AppController } from "../app/controller"
import { useDownloadIndex } from "../shared/downloads"
import { useLoad } from "../shared/loading"
import type { OpenRoute } from "../shared/route"
import { browseKey, BrowseRow, Failure, SkeletonRows } from "../shared/rows"

export function asLink(value: string): string | null {
  if (/^https?:\/\//i.test(value) || /^isrc:/i.test(value)) return value
  return /^[a-z]{2}[a-z0-9]{3}[0-9]{7}$/i.test(value) ? `isrc:${value}` : null
}

function itemsOf(resolved: Resolved): BrowseItem[] {
  switch (resolved.kind) {
    case "media": return [{ kind: "media", media: resolved.media }]
    case "choices": return resolved.items.map(media => ({ kind: "media", media }))
    case "collection": return [{ kind: "collection", collection: resolved.collection.ref }]
    case "artist": return [{ kind: "artist", artist: resolved.page.artist }]
    case "library": return []
  }
}

export function LinkResults({ app, link, open }: { app: AppController; link: string; open: OpenRoute }) {
  const downloadFor = useDownloadIndex(app)
  const { state, retry } = useLoad(async signal => (await app.engine()).catalog.resolve(link, signal), [])

  useEffect(() => {
    if (state.status !== "ready") return
    if (state.value.kind === "collection") open({ kind: "collection", ref: state.value.collection.ref })
    if (state.value.kind === "artist") open({ kind: "artist", artist: state.value.page.artist })
  }, [state.status])

  if (state.status === "loading") return <SkeletonRows count={1} />
  if (state.status === "failed") return <Failure message={state.message} retry={retry} />
  return (
    <LazyVStack spacing={0}>
      {itemsOf(state.value).map((item, position) => <BrowseRow key={browseKey(item, position)} app={app} item={item} downloadFor={downloadFor} open={open} />)}
    </LazyVStack>
  )
}
