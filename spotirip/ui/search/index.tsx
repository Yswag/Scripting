import {
  Button,
  HStack,
  LazyVStack,
  ProgressView,
  Rectangle,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import { searchAll, searchSpotify } from "../../services/spotify"
import type {
  SearchItem,
  SearchKind,
  SearchPage,
  SpotifySession,
  UnifiedSearchResult,
} from "../../services/spotify"
import type { QueueStatus } from "../../services/queue"
import { errorText, useAppState, type AppController } from "../app/controller"
import { startDownload } from "../app/pending-downloads"
import type { OpenRoute } from "../app/stack"
import { Cover } from "../shared/artwork"
import { useDownloadStatus, type DownloadStatusLookup } from "../shared/download-status"
import {
  SPOTIFY_BG,
  SPOTIFY_DANGER,
  SPOTIFY_GREEN,
  SPOTIFY_TEXT,
  SPOTIFY_TEXT_MUTED,
  cardBackground,
} from "../shared/theme"
import {
  ChevronIcon,
  ChipBar,
  DownloadButton,
  EmptyCard,
  MediaCard,
  MediaListRow,
  SectionHeader,
  kindLabel,
  type ChipOption,
} from "../shared/ui"
import { PlayableTrackRow } from "../shared/play-button"
import { useLinkJump, type LinkJump } from "./links"

type SearchFilter = "all" | SearchKind

const FILTER_CHIPS: Array<ChipOption<SearchFilter>> = [
  { id: "all", label: "全部" },
  { id: "track", label: "歌曲" },
  { id: "artist", label: "藝人" },
  { id: "album", label: "專輯" },
  { id: "playlist", label: "播放清單" },
  { id: "episode", label: "單集" },
]

function hasUnifiedResults(result: UnifiedSearchResult): boolean {
  return (
    result.topResults.length > 0 ||
    result.tracks.length > 0 ||
    result.artists.length > 0 ||
    result.albums.length > 0 ||
    result.playlists.length > 0 ||
    result.episodes.length > 0
  )
}

function topResultSubtitle(item: SearchItem): string {
  const typeText: string = kindLabel(item.kind)
  if (item.subtitle === "") return typeText
  return typeText + " · " + item.subtitle
}

function SeeAllButton({ action }: { action: () => void }) {
  return (
    <Button buttonStyle="plain" action={action}>
      <Text font="footnote" fontWeight="semibold" foregroundStyle={SPOTIFY_TEXT_MUTED} padding={{ vertical: 2 }}>
        顯示全部
      </Text>
    </Button>
  )
}

function TopResultCard({
  item,
  status,
  action,
}: {
  item: SearchItem
  status: QueueStatus | null
  action: () => void
}) {
  const isArtist: boolean = item.kind === "artist"
  const isTrack: boolean = item.kind === "track"
  const card = (
    <HStack
      spacing={isTrack ? 2 : 14}
      padding={{ leading: 14, trailing: isTrack ? 2 : 14, vertical: 14 }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      background={cardBackground()}
      contentShape="rect"
    >
      <Cover
        url={item.imageUrl}
        size={64}
        radius={isArtist ? 32 : 8}
        circle={isArtist}
        icon={isArtist ? "person.fill" : "music.note"}
      />
      <VStack alignment="leading" spacing={4} padding={{ leading: isTrack ? 12 : 0 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="headline" fontWeight="bold" foregroundStyle={SPOTIFY_TEXT} lineLimit={2}>
          {item.name}
        </Text>
        <Text font="footnote" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
          {topResultSubtitle(item)}
        </Text>
      </VStack>
      {isTrack ? <DownloadButton title={item.name} status={status} onDownload={action} /> : <ChevronIcon />}
    </HStack>
  )
  if (isTrack) {
    return <VStack padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity" }}>{card}</VStack>
  }
  return (
    <Button buttonStyle="plain" padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity" }} action={action}>
      {card}
    </Button>
  )
}

function UnifiedResultsView({
  app,
  open,
  result,
  statuses,
  onActivate,
  onSelectFilter,
}: {
  app: AppController
  open: OpenRoute
  result: UnifiedSearchResult
  statuses: Record<string, QueueStatus | null>
  onActivate: (item: SearchItem) => void
  onSelectFilter: (filter: SearchFilter) => void
}) {
  const top: SearchItem | undefined = result.topResults[0]
  return (
    <VStack alignment="leading" spacing={22} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {top !== undefined ? (
        <VStack alignment="leading" spacing={10} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <SectionHeader title="最相關結果" />
          <TopResultCard item={top} status={statuses[top.uri] ?? null} action={() => onActivate(top)} />
        </VStack>
      ) : null}

      {result.tracks.length > 0 ? (
        <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <SectionHeader title="歌曲" trailing={<SeeAllButton action={() => onSelectFilter("track")} />} />
          <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            {result.tracks.slice(0, 5).map((item: SearchItem) => (
              <PlayableTrackRow
                key={item.uri}
                app={app}
                open={open}
                items={result.tracks}
                item={item}
                showCover={true}
                status={statuses[item.uri] ?? null}
                onDownload={() => onActivate(item)}
              />
            ))}
          </VStack>
        </VStack>
      ) : null}

      {result.artists.length > 0 ? (
        <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <SectionHeader title="藝人" trailing={<SeeAllButton action={() => onSelectFilter("artist")} />} />
          <ScrollView axes="horizontal" scrollIndicator="hidden">
            <HStack spacing={14} padding={{ horizontal: 16 }}>
              {result.artists.slice(0, 10).map((item: SearchItem) => (
                <MediaCard
                  key={item.uri}
                  title={item.name}
                  imageUrl={item.imageUrl}
                  circle={true}
                  icon="person.fill"
                  action={() => onActivate(item)}
                />
              ))}
            </HStack>
          </ScrollView>
        </VStack>
      ) : null}

      {result.albums.length > 0 ? (
        <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <SectionHeader title="專輯" trailing={<SeeAllButton action={() => onSelectFilter("album")} />} />
          <ScrollView axes="horizontal" scrollIndicator="hidden">
            <HStack spacing={14} padding={{ horizontal: 16 }}>
              {result.albums.slice(0, 10).map((item: SearchItem) => (
                <MediaCard
                  key={item.uri}
                  title={item.name}
                  subtitle={item.subtitle}
                  imageUrl={item.imageUrl}
                  action={() => onActivate(item)}
                />
              ))}
            </HStack>
          </ScrollView>
        </VStack>
      ) : null}

      {result.playlists.length > 0 ? (
        <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <SectionHeader title="播放清單" trailing={<SeeAllButton action={() => onSelectFilter("playlist")} />} />
          <ScrollView axes="horizontal" scrollIndicator="hidden">
            <HStack spacing={14} padding={{ horizontal: 16 }}>
              {result.playlists.slice(0, 10).map((item: SearchItem) => (
                <MediaCard
                  key={item.uri}
                  title={item.name}
                  subtitle={item.subtitle}
                  imageUrl={item.imageUrl}
                  action={() => onActivate(item)}
                />
              ))}
            </HStack>
          </ScrollView>
        </VStack>
      ) : null}

      {result.episodes.length > 0 ? (
        <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <SectionHeader title="單集" trailing={<SeeAllButton action={() => onSelectFilter("episode")} />} />
          <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            {result.episodes.slice(0, 4).map((item: SearchItem) => (
              <MediaListRow
                key={item.uri}
                title={item.name}
                subtitle={item.subtitle !== "" ? item.subtitle : kindLabel(item.kind)}
                imageUrl={item.imageUrl}
                action={() => onActivate(item)}
              />
            ))}
          </VStack>
        </VStack>
      ) : null}
    </VStack>
  )
}

export function SearchScreen({
  app,
  open,
}: {
  app: AppController
  open: OpenRoute
}) {
  const state = useAppState(app)
  const statusOf: DownloadStatusLookup = useDownloadStatus(state.queue, state.saved)
  const [query, setQuery] = useState<string>("")
  const [filter, setFilter] = useState<SearchFilter>("all")
  const [unified, setUnified] = useState<UnifiedSearchResult | null>(null)
  const [results, setResults] = useState<SearchItem[]>([])
  const [loading, setLoading] = useState<boolean>(false)
  const [searched, setSearched] = useState<boolean>(false)
  const [error, setError] = useState<string>("")
  const unifiedCache = useRef<{ term: string; data: UnifiedSearchResult } | null>(null)
  const trimmed: string = query.trim()
  const jump: LinkJump = useLinkJump(app, open, trimmed, (): void => setQuery(""))
  const busy: boolean = jump.active ? jump.error === "" : loading
  const message: string = jump.active ? jump.error : error

  useEffect(() => {
    if (trimmed === "" || jump.active) {
      setUnified(null)
      setResults([])
      setLoading(false)
      setSearched(false)
      setError("")
      return
    }
    if (filter === "all" && unifiedCache.current !== null && unifiedCache.current.term === trimmed) {
      setUnified(unifiedCache.current.data)
      setLoading(false)
      setSearched(true)
      setError("")
      return
    }
    let cancelled = false
    setLoading(true)
    setError("")
    const timer = setTimeout((): void => {
      void (async (): Promise<void> => {
        try {
          const session: SpotifySession = await app.session()
          if (filter === "all") {
            const data: UnifiedSearchResult = await searchAll(session, trimmed, 10)
            if (cancelled) return
            unifiedCache.current = { term: trimmed, data }
            setUnified(data)
            setSearched(true)
            setError("")
          } else {
            const page: SearchPage = await searchSpotify(session, trimmed, filter, 0, 30)
            if (cancelled) return
            setResults(page.items)
            setSearched(true)
            setError("")
          }
        } catch (failure) {
          if (!cancelled) {
            if (filter === "all") setUnified(null)
            else setResults([])
            setSearched(true)
            setError(errorText(failure))
          }
        } finally {
          if (!cancelled) setLoading(false)
        }
      })()
    }, 350)
    return (): void => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [trimmed, filter])

  const enqueueItem = (item: SearchItem): void => {
    startDownload(app, open, [{
      link: item.uri,
      title: item.name,
      subtitle: item.subtitle,
      imageUrl: item.imageUrl,
    }])
  }

  const activate = (item: SearchItem): void => {
    if (item.kind === "track") {
      enqueueItem(item)
      return
    }
    if (item.kind === "episode") {
      open({ kind: "episode", uri: item.uri, title: item.name, subtitle: item.subtitle, imageUrl: item.imageUrl })
      return
    }
    if (item.kind === "album" || item.kind === "playlist") {
      open({ kind: item.kind, uri: item.uri, title: item.name, subtitle: item.subtitle, imageUrl: item.imageUrl })
      return
    }
    if (item.kind === "artist") {
      open({ kind: "artist", uri: item.uri, title: item.name, imageUrl: item.imageUrl })
    }
  }

  const unifiedStatuses: Record<string, QueueStatus | null> = {}
  if (unified !== null) {
    for (const item of unified.topResults.slice(0, 1).concat(unified.tracks.slice(0, 5))) {
      if (item.kind === "track") unifiedStatuses[item.uri] = statusOf(item.uri)
    }
  }

  return (
    <ZStack
      navigationTitle="搜尋"
      navigationBarTitleDisplayMode="inline"
      background={<Rectangle fill={SPOTIFY_BG} ignoresSafeArea={true} />}
      searchable={{ value: query, onChanged: setQuery, placement: "navigationBarDrawer" }}
    >
      <ScrollView scrollDismissesKeyboard="immediately" scrollIndicator="hidden">
        <VStack alignment="leading" spacing={16} padding={{ top: 6, bottom: 28 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {trimmed !== "" && !jump.active ? (
            <ChipBar items={FILTER_CHIPS} selected={filter} onSelect={setFilter} />
          ) : null}

          {trimmed === "" ? null : busy ? (
            <HStack padding={{ vertical: 40 }} frame={{ maxWidth: "infinity" }}>
              <Spacer />
              <ProgressView tint={SPOTIFY_GREEN} />
              <Spacer />
            </HStack>
          ) : message !== "" ? (
            <ZStack padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity" }}>
              <Text font="footnote" foregroundStyle={SPOTIFY_DANGER} padding={16} frame={{ maxWidth: "infinity", alignment: "leading" }} background={cardBackground()}>
                {message}
              </Text>
            </ZStack>
          ) : filter === "all" ? (
            unified !== null && hasUnifiedResults(unified) ? (
              <UnifiedResultsView
                app={app}
                open={open}
                result={unified}
                statuses={unifiedStatuses}
                onActivate={activate}
                onSelectFilter={setFilter}
              />
            ) : searched ? (
              <EmptyCard icon="magnifyingglass" title="找不到結果" />
            ) : null
          ) : results.length > 0 ? (
            <LazyVStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              {results.map((item: SearchItem) => {
                if (item.kind === "track") {
                  return (
                    <PlayableTrackRow
                      key={item.uri}
                      app={app}
                      open={open}
                      items={results}
                      item={item}
                      showCover={true}
                      status={statusOf(item.uri)}
                      onDownload={() => activate(item)}
                    />
                  )
                }
                return (
                  <MediaListRow
                    key={item.uri}
                    title={item.name}
                    subtitle={item.subtitle !== "" ? item.subtitle : kindLabel(item.kind)}
                    imageUrl={item.imageUrl}
                    circle={item.kind === "artist"}
                    icon={item.kind === "artist" ? "person.fill" : "music.note"}
                    action={() => activate(item)}
                  />
                )
              })}
            </LazyVStack>
          ) : searched ? (
            <EmptyCard icon="magnifyingglass" title="找不到結果" />
          ) : null}
        </VStack>
      </ScrollView>
    </ZStack>
  )
}
