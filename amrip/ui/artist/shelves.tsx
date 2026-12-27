import { Button, HStack, LazyHStack, ProgressView, ScrollView, Spacer, Text, VStack, useState, type VirtualNode } from "scripting"
import type { BrowseCategory, CollectionRef } from "../../services/catalog"
import type { AppController } from "../app/controller"
import { useStrings } from "../i18n"
import { Cover } from "../shared/cover"
import { useDownloadIndex } from "../shared/downloads"
import { usePages, type Pages } from "../shared/loading"
import { EDGE } from "../shared/paint"
import type { OpenRoute } from "../shared/route"
import { browseKey, BrowseRow, Failure, MoreRow } from "../shared/rows"

const TILE = 164
const COLLAPSED = 5

function Shelf({ title, pages, trailing = null, children }: { title: string; pages: Pages; trailing?: VirtualNode | null; children: VirtualNode }) {
  if (pages.items.length === 0 && !pages.loading && pages.error === null) return null
  return (
    <VStack alignment="leading" spacing={0} padding={{ top: 24 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <HStack padding={{ horizontal: EDGE, bottom: 10 }}>
        <Text font="title2" fontWeight="black">{title}</Text>
        <Spacer />
        {trailing}
      </HStack>
      {pages.items.length === 0 && pages.loading ? <ProgressView frame={{ maxWidth: "infinity" }} padding={24} /> : null}
      {pages.items.length === 0 && pages.error !== null ? <Failure message={pages.error} retry={pages.loadMore} /> : null}
      {children}
    </VStack>
  )
}

function Tile({ album, open }: { album: CollectionRef; open: OpenRoute }) {
  return (
    <Button buttonStyle="plain" action={() => open({ kind: "collection", ref: album })}>
      <VStack alignment="leading" spacing={6} frame={{ width: TILE, alignment: "leading" }} contentShape="rect">
        <Cover artwork={album.artwork} size={TILE} />
        <Text font="subheadline" fontWeight="semibold" lineLimit={{ max: 2, reservesSpace: true }}>{album.title}</Text>
      </VStack>
    </Button>
  )
}

export function AlbumShelf({ title, category, open }: { title: string; category: BrowseCategory; open: OpenRoute }) {
  const pages = usePages(category.loadPage, null, [category.id])
  return (
    <Shelf title={title} pages={pages}>
      <ScrollView axes="horizontal" scrollIndicator="hidden">
        <LazyHStack spacing={12} padding={{ horizontal: EDGE }} alignment="top">
          {pages.items.map((item, position) => item.kind === "collection" ? <Tile key={browseKey(item, position)} album={item.collection} open={open} /> : null)}
          {pages.items.length > 0 ? <MoreRow pages={pages} /> : null}
        </LazyHStack>
      </ScrollView>
    </Shelf>
  )
}

export function SongShelf({ app, title, category, open }: { app: AppController; title: string; category: BrowseCategory; open: OpenRoute }) {
  const pages = usePages(category.loadPage, null, [category.id])
  const t = useStrings()
  const [expanded, setExpanded] = useState<boolean>(false)
  const downloadFor = useDownloadIndex(app)
  const visible = expanded ? pages.items : pages.items.slice(0, COLLAPSED)
  const toggle = pages.items.length > COLLAPSED
    ? <Button title={expanded ? t.artist.showLess : t.artist.showAll} tint="label" action={() => setExpanded(!expanded)} />
    : null
  return (
    <Shelf title={title} pages={pages} trailing={toggle}>
      <VStack spacing={0}>
        {visible.map((item, position) => <BrowseRow key={browseKey(item, position)} app={app} item={item} downloadFor={downloadFor} open={open} />)}
        {expanded ? <MoreRow pages={pages} /> : null}
      </VStack>
    </Shelf>
  )
}
