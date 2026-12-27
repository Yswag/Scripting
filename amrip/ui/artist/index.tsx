import { LazyVStack, ProgressView, ScrollView, Text, VStack } from "scripting"
import type { ArtistRef, BrowseCategory } from "../../services/catalog"
import type { AppController } from "../app/controller"
import { useStrings, type Strings } from "../i18n"
import { Cover } from "../shared/cover"
import { useLoad } from "../shared/loading"
import { EDGE, fitTitle, paintOf, SCREEN_WIDTH } from "../shared/paint"
import { PLAIN_TOP_EDGE } from "../shared/platform"
import type { OpenRoute } from "../shared/route"
import { Failure } from "../shared/rows"
import { AlbumShelf, SongShelf } from "./shelves"

const SECTIONS: Array<[string, keyof Strings["artist"]]> = [
  ["artist-top-songs", "topSongs"],
  ["artist-main-albums", "albums"],
  ["artist-singles-eps", "singles"],
  ["artist-live-albums", "live"],
  ["artist-compilation-albums", "compilations"],
  ["artist-all-albums", "allAlbums"],
]

function Header({ artist }: { artist: ArtistRef }) {
  const paint = paintOf(artist.artwork)
  return (
    <VStack spacing={0} alignment="leading" background={paint.background}>
      <Cover artwork={artist.artwork} size={SCREEN_WIDTH} />
      <VStack alignment="leading" spacing={0} padding={{ horizontal: EDGE, vertical: 14 }} frame={{ width: SCREEN_WIDTH, alignment: "leading" }}>
        <Text
          {...fitTitle(artist.name, { width: SCREEN_WIDTH - EDGE * 2, max: 96, min: 36 })}
          fontWeight="black"
          fontWidth="compressed"
          minScaleFactor={0.6}
          foregroundStyle={paint.ink}
        >
          {artist.name}
        </Text>
      </VStack>
    </VStack>
  )
}

export function ArtistScreen({ app, artist, open }: { app: AppController; artist: ArtistRef; open: OpenRoute }) {
  const t = useStrings()
  const { state, retry } = useLoad(async signal => (await app.engine()).catalog.artist(artist, signal), [artist.id])
  const categories = new Map<string, BrowseCategory>(state.status === "ready" ? state.value.categories.map(category => [category.id, category]) : [])
  return (
    <ScrollView
      ignoresSafeArea={{ edges: "top" }}
      scrollIndicator="hidden"
      {...PLAIN_TOP_EDGE}
      navigationBarTitleDisplayMode="inline"
      toolbarBackgroundVisibility={{ visibility: "hidden", bars: ["navigationBar"] }}
    >
      <LazyVStack spacing={0} alignment="leading">
        <Header artist={state.status === "ready" ? state.value.artist : artist} />
        {state.status === "loading" ? <ProgressView frame={{ maxWidth: "infinity" }} padding={32} /> : null}
        {state.status === "failed" ? <Failure message={state.message} retry={retry} /> : null}
        {SECTIONS.map(([id, name]) => {
          const category = categories.get(id)
          if (category === undefined) return null
          return id === "artist-top-songs"
            ? <SongShelf key={id} app={app} title={t.artist[name]} category={category} open={open} />
            : <AlbumShelf key={id} title={t.artist[name]} category={category} open={open} />
        })}
      </LazyVStack>
    </ScrollView>
  )
}
