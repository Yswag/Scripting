import {
  Button,
  HStack,
  Image,
  ProgressView,
  Rectangle,
  ScrollView,
  Text,
  VStack,
  ZStack,
  useEffect,
  useState,
} from "scripting"
import { CHARTS } from "../../services/spotify"
import type { ChartEntry, EpisodeItem, LibraryItem, PlaylistSummary } from "../../services/spotify"
import { useAppState, type AppController } from "../app/controller"
import type { OpenRoute } from "../app/stack"
import {
  cachedCharts,
  cachedLatestEpisodes,
  cachedLibrary,
  loadChartSummaries,
  loadLatestEpisodes,
  loadUserLibrary,
  type LibrarySnapshot,
} from "../shared/data"
import { SPOTIFY_BG, SPOTIFY_GREEN, SPOTIFY_TEXT, cardBackground, gridColumnWidth } from "../shared/theme"
import { MediaCard, PrimaryPillButton, QuickTile, SectionHeader } from "../shared/ui"

interface QuickItem {
  id: string
  title: string
  imageUrl: string
  liked: boolean
  onOpen: () => void
}

function chunkPairs<T>(items: T[]): T[][] {
  const rows: T[][] = []
  for (let index = 0; index < items.length; index += 2) {
    rows.push(items.slice(index, index + 2))
  }
  return rows
}

export function BrowseScreen({ app, open, exit }: { app: AppController; open: OpenRoute; exit: () => void }) {
  const state = useAppState(app)
  const [charts, setCharts] = useState<Record<string, PlaylistSummary>>(() => cachedCharts())
  const [library, setLibrary] = useState<LibrarySnapshot | null>(() => cachedLibrary(state.username))
  const [episodes, setEpisodes] = useState<EpisodeItem[]>(() => cachedLatestEpisodes(state.username))
  const [loading, setLoading] = useState<boolean>(false)

  const reload = async (force: boolean): Promise<void> => {
    setLoading(true)
    try {
      const jobs: Array<Promise<void>> = [
        loadChartSummaries(app, force).then((summary): void => { setCharts(summary) }).catch((): void => {}),
      ]
      if (app.state().signedIn) {
        jobs.push(
          loadUserLibrary(app, force)
            .then((snapshot: LibrarySnapshot): Promise<EpisodeItem[]> => {
              setLibrary(snapshot)
              return loadLatestEpisodes(app, force)
            })
            .then((latest: EpisodeItem[]): void => { setEpisodes(latest) })
            .catch((): void => {}),
        )
      } else {
        setLibrary(null)
        setEpisodes([])
      }
      await Promise.all(jobs)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    setEpisodes(cachedLatestEpisodes(state.username))
    if (state.signedIn) {
      void loadLatestEpisodes(app, false)
        .then((latest: EpisodeItem[]): void => { if (active) setEpisodes(latest) })
        .catch((): void => {})
    }
    void (async (): Promise<void> => {
      try {
        const [chartData, libData] = await Promise.all([
          loadChartSummaries(app, false).catch(() => cachedCharts()),
          state.signedIn ? loadUserLibrary(app, false).catch(() => cachedLibrary(state.username)) : Promise.resolve(null),
        ])
        if (!active) return
        setCharts(chartData)
        setLibrary(libData)
      } catch {}
    })()
    return (): void => { active = false }
  }, [state.signedIn, state.username])

  const items: LibraryItem[] = library?.items ?? []
  const likedItem: LibraryItem | undefined = items.find((entry: LibraryItem): boolean => entry.kind === "liked")
  const playlists: LibraryItem[] = items.filter((entry: LibraryItem): boolean => entry.kind === "playlist")

  const quickItems: QuickItem[] = []
  if (state.signedIn && likedItem !== undefined) {
    quickItems.push({
      id: "liked",
      title: likedItem.name,
      imageUrl: likedItem.imageUrl,
      liked: true,
      onOpen: () => open({ kind: "liked", count: likedItem.count }),
    })
  }
  if (state.signedIn) {
    for (const playlist of playlists) {
      if (quickItems.length >= 6) break
      quickItems.push({
        id: playlist.uri,
        title: playlist.name,
        imageUrl: playlist.imageUrl,
        liked: false,
        onOpen: () => open({
          kind: "playlist",
          uri: playlist.uri,
          title: playlist.name,
          subtitle: playlist.subtitle,
          imageUrl: playlist.imageUrl,
          accentHex: playlist.accentHex,
        }),
      })
    }
  }

  const tileWidth: number = gridColumnWidth(2, 16, 8)
  const quickRows: QuickItem[][] = chunkPairs(quickItems)

  return (
    <ZStack
      navigationTitle="首頁"
      navigationBarTitleDisplayMode="inline"
      background={<Rectangle fill={SPOTIFY_BG} ignoresSafeArea={true} />}
      toolbar={{
        topBarLeading: <Button title="關閉" systemImage="xmark" labelStyle="iconOnly" action={exit} />,
      }}
    >
      <ScrollView refreshable={async () => { await reload(true) }} scrollIndicator="hidden">
        <VStack alignment="leading" spacing={24} padding={{ top: 8, bottom: 28 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {quickRows.length > 0 ? (
            <VStack alignment="leading" spacing={8} padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              {quickRows.map((pair: QuickItem[], rowIndex: number) => (
                <HStack key={String(rowIndex)} spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  {pair.map((tile: QuickItem) => (
                    <QuickTile
                      key={tile.id}
                      title={tile.title}
                      imageUrl={tile.imageUrl}
                      liked={tile.liked}
                      width={tileWidth}
                      action={tile.onOpen}
                    />
                  ))}
                </HStack>
              ))}
            </VStack>
          ) : null}

          {episodes.length > 0 ? (
            <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <SectionHeader title="最新單集" />
              <ScrollView axes="horizontal" scrollIndicator="hidden">
                <HStack spacing={14} padding={{ horizontal: 16 }}>
                  {episodes.map((episode: EpisodeItem) => (
                    <MediaCard
                      key={episode.uri}
                      title={episode.name}
                      subtitle={episode.subtitle}
                      imageUrl={episode.imageUrl}
                      icon="mic.fill"
                      action={() => open({
                        kind: "episode",
                        uri: episode.uri,
                        title: episode.name,
                        subtitle: episode.subtitle,
                        imageUrl: episode.imageUrl,
                      })}
                    />
                  ))}
                </HStack>
              </ScrollView>
            </VStack>
          ) : null}

          <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <SectionHeader
              title="熱門排行榜"
              trailing={loading ? <ProgressView tint={SPOTIFY_GREEN} /> : undefined}
            />
            <ScrollView axes="horizontal" scrollIndicator="hidden">
              <HStack spacing={14} padding={{ horizontal: 16 }}>
                {CHARTS.map((chart: ChartEntry) => {
                  const summary: PlaylistSummary | undefined = charts[chart.uri]
                  const title: string = summary?.name && summary.name !== "" ? summary.name : chart.name
                  const subtitle: string = summary?.owner && summary.owner !== "" ? summary.owner : "Spotify"
                  return (
                    <MediaCard
                      key={chart.id}
                      title={title}
                      subtitle={subtitle}
                      imageUrl={summary?.imageUrl ?? ""}
                      action={() => open({
                        kind: "playlist",
                        uri: chart.uri,
                        title,
                        subtitle,
                        imageUrl: summary?.imageUrl ?? "",
                        accentHex: summary?.accentHex ?? "",
                      })}
                    />
                  )
                })}
              </HStack>
            </ScrollView>
          </VStack>

          {!state.signedIn ? (
            <ZStack padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity" }}>
              <HStack spacing={14} padding={{ horizontal: 16, vertical: 16 }} frame={{ maxWidth: "infinity", alignment: "leading" }} background={cardBackground()}>
                <Image systemName="person.crop.circle.fill" font="title" foregroundStyle={SPOTIFY_GREEN} />
                <Text font="headline" fontWeight="bold" foregroundStyle={SPOTIFY_TEXT} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  Spotify 帳號
                </Text>
                <PrimaryPillButton title="登入" action={() => open({ kind: "login" })} />
              </HStack>
            </ZStack>
          ) : null}
        </VStack>
      </ScrollView>
    </ZStack>
  )
}
