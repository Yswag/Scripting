import { Button, GeometryReader, Group, HStack, Image, LazyVStack, ProgressView, ScrollView, Text, VStack, useObservable, useState, type Color, type GeometryProxy } from "scripting"
import type { BrowseShelf } from "../../services/catalog"
import type { AppController } from "../app/controller"
import { CloseButton } from "../shared/close-button"
import { useDownloadIndex } from "../shared/downloads"
import { useLoad, usePages } from "../shared/loading"
import { paintOf, schemeOf } from "../shared/paint"
import type { OpenRoute } from "../shared/route"
import { browseKey, Failure, MoreRow } from "../shared/rows"
import { defaultShelf, loadHome, sleeveOf, type HomeGroup } from "./home"
import { ShelfPicker } from "./picker"
import { Sleeve, sleeveLayout, type SleeveLayout } from "./sleeve"

function ShelfButton({ title, tint, press }: { title: string; tint: Color; press: () => void }) {
  return (
    <Button tint={tint} action={press}>
      <HStack spacing={6}>
        <Text fontWeight="semibold" lineLimit={1}>{title}</Text>
        <Image systemName="chevron.down" font="footnote" fontWeight="bold" />
      </HStack>
    </Button>
  )
}

function Sleeves({ app, shelf, layout, open, exit, chooseShelf }: {
  app: AppController
  shelf: BrowseShelf
  layout: SleeveLayout
  open: OpenRoute
  exit: () => void
  chooseShelf: () => void
}) {
  const pages = usePages(shelf.loadPage, shelf.first, [])
  const downloadFor = useDownloadIndex(app)
  const shown = useObservable<string | null>(null)
  const current = pages.items.find((item, position) => browseKey(item, position) === shown.value) ?? pages.items[0]
  const artwork = current === undefined ? null : sleeveOf(current)?.artwork ?? null
  const { ink } = paintOf(artwork)
  return (
    <ScrollView
      scrollIndicator="hidden"
      scrollTargetBehavior="viewAlignedLimitAlwaysByOne"
      scrollPosition={{ value: shown, anchor: "center" }}
      ignoresSafeArea
      toolbarColorScheme={{ colorScheme: schemeOf(artwork), bars: ["navigationBar"] }}
      toolbar={{
        topBarLeading: <CloseButton exit={exit} tint={ink} />,
        topBarTrailing: <ShelfButton title={shelf.title} tint={ink} press={chooseShelf} />,
      }}
    >
      <LazyVStack spacing={0} scrollTargetLayout>
        {pages.items.map((item, position) => {
          const content = sleeveOf(item)
          if (content === null) return null
          return (
            <Sleeve
              key={browseKey(item, position)}
              app={app}
              content={content}
              layout={layout}
              download={content.media === null ? null : downloadFor(content.media)}
              open={open}
            />
          )
        })}
        <MoreRow pages={pages} />
      </LazyVStack>
    </ScrollView>
  )
}

function Home({ app, groups, open, exit }: { app: AppController; groups: HomeGroup[]; open: OpenRoute; exit: () => void }) {
  const [selected, setSelected] = useState<string>(defaultShelf(groups).id)
  const [choosing, setChoosing] = useState<boolean>(false)
  const shelf = groups.flatMap(group => group.shelves).find(candidate => candidate.id === selected) ?? defaultShelf(groups)
  const choose = (id: string): void => {
    setSelected(id)
    setChoosing(false)
  }
  return (
    <Group
      sheet={{
        isPresented: choosing,
        onChanged: setChoosing,
        content: <ShelfPicker groups={groups} selected={shelf.id} choose={choose} />,
      }}
    >
      <GeometryReader>
        {(proxy: GeometryProxy) => (
          <Sleeves
            key={shelf.id}
            app={app}
            shelf={shelf}
            layout={sleeveLayout(proxy.size, proxy.safeAreaInsets)}
            open={open}
            exit={exit}
            chooseShelf={() => setChoosing(true)}
          />
        )}
      </GeometryReader>
    </Group>
  )
}

export function BrowseScreen({ app, open, exit }: { app: AppController; open: OpenRoute; exit: () => void }) {
  const { state, retry } = useLoad<HomeGroup[]>(async (signal, publish) => loadHome((await app.engine()).catalog, signal, publish), [])
  return (
    <Group navigationBarTitleDisplayMode="inline" toolbarBackgroundVisibility={{ visibility: "hidden", bars: ["navigationBar"] }}>
      {state.status === "ready" ? <Home app={app} groups={state.value} open={open} exit={exit} /> : (
        <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }} toolbar={{ topBarLeading: <CloseButton exit={exit} /> }}>
          {state.status === "failed" ? <Failure message={state.message} retry={retry} /> : <ProgressView />}
        </VStack>
      )}
    </Group>
  )
}
