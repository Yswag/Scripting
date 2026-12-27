import { Button, Label, LazyVStack, List, ScrollView, Text } from "scripting"
import type { BrowseCategory } from "../../services/catalog"
import type { AppController } from "../app/controller"
import { useStrings, type Strings } from "../i18n"
import { CloseButton } from "../shared/close-button"
import { useDownloadIndex } from "../shared/downloads"
import { DisplayError } from "../shared/errors"
import { Chevron, ListRow } from "../shared/list-row"
import { useLoad, usePages } from "../shared/loading"
import type { LibraryKind, OpenRoute } from "../shared/route"
import { browseKey, BrowseRow, Failure, MoreRow, SkeletonRows } from "../shared/rows"

type TextKey = keyof Strings["library"]

const CATEGORIES: Array<{ id: LibraryKind; title: TextKey; symbol: string; empty: TextKey }> = [
  { id: "library-playlists", title: "playlists", symbol: "music.note.list", empty: "noPlaylists" },
  { id: "library-albums", title: "albums", symbol: "square.stack", empty: "noAlbums" },
  { id: "library-songs", title: "songs", symbol: "music.note", empty: "noSongs" },
]

export function LibraryScreen({ open, exit }: { open: OpenRoute; exit: () => void }) {
  const t = useStrings()
  return (
    <List
      navigationTitle={t.tabs.library}
      toolbar={{
        topBarLeading: <CloseButton exit={exit} />,
        topBarTrailing: <Button title={t.settings.title} systemImage="gearshape" labelStyle="iconOnly" action={() => open({ kind: "settings" })} />,
      }}
    >
      {CATEGORIES.map(category => (
        <ListRow
          key={category.id}
          label={<Label title={t.library[category.title]} systemImage={category.symbol} foregroundStyle="label" />}
          trailing={<Chevron />}
          action={() => open({ kind: "library", category: category.id })}
        />
      ))}
    </List>
  )
}

function CategoryRows({ app, category, empty, open }: { app: AppController; category: BrowseCategory; empty: string; open: OpenRoute }) {
  const pages = usePages(category.loadPage, null, [])
  const downloadFor = useDownloadIndex(app)
  if (pages.items.length === 0) {
    if (pages.loading) return <SkeletonRows count={8} />
    if (pages.error !== null) return <Failure message={pages.error} retry={pages.loadMore} />
    return <Text font="title3" foregroundStyle="secondaryLabel" padding={{ top: 80 }}>{empty}</Text>
  }
  return (
    <LazyVStack spacing={0}>
      {pages.items.map((item, position) => <BrowseRow key={browseKey(item, position)} app={app} item={item} downloadFor={downloadFor} open={open} />)}
      <MoreRow pages={pages} />
    </LazyVStack>
  )
}

export function LibraryCategoryScreen({ app, kind, open }: { app: AppController; kind: LibraryKind; open: OpenRoute }) {
  const t = useStrings()
  const info = CATEGORIES.find(category => category.id === kind) ?? CATEGORIES[0]
  const { state, retry } = useLoad(async () => {
    const found = (await app.engine()).catalog.library().find(category => category.id === kind)
    if (found === undefined) throw new DisplayError(t.library[info.empty])
    return found
  }, [kind])
  return (
    <ScrollView navigationTitle={t.library[info.title]}>
      {state.status === "loading" ? <SkeletonRows count={8} /> : null}
      {state.status === "failed" ? <Failure message={state.message} retry={retry} /> : null}
      {state.status === "ready" ? <CategoryRows app={app} category={state.value} empty={t.library[info.empty]} open={open} /> : null}
    </ScrollView>
  )
}
