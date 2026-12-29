import {
  HStack,
  LazyVStack,
  ProgressView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useState,
} from "scripting"
import { fetchLikedTracks } from "../../services/spotify"
import type { SearchItem, SearchPage, SpotifySession } from "../../services/spotify"
import type { QueueEntryInput } from "../../services/queue"
import { errorText, useAppState, type AppController } from "../app/controller"
import { startDownload } from "../app/pending-downloads"
import type { OpenRoute } from "../app/stack"
import { LikedSongsCover } from "../shared/artwork"
import { useDownloadStatus, type DownloadStatusLookup } from "../shared/download-status"
import { SPOTIFY_DANGER, SPOTIFY_GREEN, SPOTIFY_TEXT, SPOTIFY_TEXT_MUTED } from "../shared/theme"
import {
  EmptyCard,
  PrimaryPillButton,
  SecondaryPillButton,
} from "../shared/ui"
import { PlayableTrackRow } from "../shared/play-button"
import { HeroPage } from "./hero-page"
import { trackRowKey, useTrackSelection, type TrackSelection } from "./selection"

const PAGE_SIZE: number = 50

export function LikedSongsScreen({
  app,
  initialCount = 0,
  open,
}: {
  app: AppController
  initialCount?: number
  open: OpenRoute
}) {
  const state = useAppState(app)
  const statusOf: DownloadStatusLookup = useDownloadStatus(state.queue, state.saved)
  const [tracks, setTracks] = useState<SearchItem[]>([])
  const [total, setTotal] = useState<number>(initialCount)
  const [loading, setLoading] = useState<boolean>(true)
  const [loadingMore, setLoadingMore] = useState<boolean>(false)
  const [error, setError] = useState<string>("")

  const loadPage = async (offset: number, replace: boolean): Promise<void> => {
    if (replace) setLoading(true)
    else setLoadingMore(true)
    setError("")
    try {
      const session: SpotifySession | null = await app.userSession()
      if (session === null) {
        setError("請先登入 Spotify")
        return
      }
      const page: SearchPage = await fetchLikedTracks(session, offset, PAGE_SIZE)
      setTotal(page.total)
      setTracks((prev: SearchItem[]): SearchItem[] => (replace ? page.items : prev.concat(page.items)))
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      if (replace) setLoading(false)
      else setLoadingMore(false)
    }
  }

  useEffect(() => {
    void loadPage(0, true)
  }, [state.username])

  const enqueueTrack = (item: SearchItem): void => {
    startDownload(app, open, [{
      link: item.uri,
      title: item.name,
      subtitle: item.subtitle,
      imageUrl: item.imageUrl,
    }])
  }

  const enqueueGroup = (items: SearchItem[]): void => {
    if (items.length === 0) return
    const entries: QueueEntryInput[] = items.map((item: SearchItem): QueueEntryInput => ({
      link: item.uri,
      title: item.name,
      subtitle: item.subtitle,
      imageUrl: item.imageUrl,
      groupKey: "spotify:collection:tracks",
      groupTitle: "已按讚的歌曲",
      groupSubtitle: String(items.length) + " 首歌曲",
      groupImageUrl: "https://misc.scdn.co/liked-songs/liked-songs-300.png",
    }))
    startDownload(app, open, entries)
  }
  const enqueueLoaded = (): void => enqueueGroup(tracks)

  const selection: TrackSelection = useTrackSelection(tracks, statusOf)
  const downloadSelected = (): void => {
    enqueueGroup(selection.chosen)
    selection.finish()
  }

  const hasMore: boolean = total > tracks.length
  const countText: string = total > 0 ? total.toLocaleString("en-US") + " 首歌曲" : ""

  return (
    <HeroPage
      title="已按讚的歌曲"
      imageUrl=""
      accentHex="#5018F0"
      heroHeight={410}
      collapseAt={210}
      downloadTitle="下載"
      onDownload={tracks.length > 0 ? enqueueLoaded : undefined}
      selection={selection}
      onDownloadSelected={downloadSelected}
      onReload={async (): Promise<void> => { await loadPage(0, true) }}
    >
        <VStack alignment="leading" spacing={0} padding={{ bottom: 36 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <VStack alignment="leading" spacing={16} padding={{ top: 18, horizontal: 16, bottom: 14 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <HStack frame={{ maxWidth: "infinity" }}>
                <Spacer />
                <ZStack shadow={{ color: "rgba(0,0,0,0.45)", radius: 18, x: 0, y: 10 }}>
                  <LikedSongsCover size={184} radius={10} />
                </ZStack>
                <Spacer />
              </HStack>

              <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                <Text font="title2" fontWeight="bold" foregroundStyle={SPOTIFY_TEXT}>
                  已按讚的歌曲
                </Text>
                {countText !== "" ? (
                  <Text font="footnote" foregroundStyle={SPOTIFY_TEXT_MUTED}>
                    {countText}
                  </Text>
                ) : null}
              </VStack>

              <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                <PrimaryPillButton
                  title={tracks.length > 0 && hasMore ? "下載已載入 (" + String(tracks.length) + ")" : "下載全部"}
                  systemImage="arrow.down.circle.fill"
                  disabled={tracks.length === 0 || selection.active}
                  action={enqueueLoaded}
                />
                <Spacer />
              </HStack>
          </VStack>

          {loading ? (
            <HStack padding={{ vertical: 36 }} frame={{ maxWidth: "infinity" }}>
              <Spacer />
              <ProgressView tint={SPOTIFY_GREEN} />
              <Spacer />
            </HStack>
          ) : error !== "" ? (
            <Text font="footnote" foregroundStyle={SPOTIFY_DANGER} padding={{ horizontal: 16, vertical: 16 }}>
              {error}
            </Text>
          ) : tracks.length === 0 ? (
            <EmptyCard icon="heart" title="沒有已按讚的歌曲" />
          ) : (
            <VStack alignment="leading" spacing={16} padding={{ top: 4 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <LazyVStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                {tracks.map((item: SearchItem, index: number) => (
                  <PlayableTrackRow
                    key={trackRowKey(item, index)}
                    app={app}
                    open={open}
                    items={tracks}
                    item={item}
                    showCover={true}
                    status={statusOf(item.uri)}
                    selection={selection.rowOf(item)}
                    onDownload={() => enqueueTrack(item)}
                  />
                ))}
              </LazyVStack>

              {hasMore ? (
                <HStack padding={{ vertical: 8 }} frame={{ maxWidth: "infinity" }}>
                  <Spacer />
                  {loadingMore ? (
                    <ProgressView tint={SPOTIFY_GREEN} />
                  ) : (
                    <SecondaryPillButton
                      title={"載入更多 (" + String(tracks.length) + " / " + String(total) + ")"}
                      action={() => { void loadPage(tracks.length, false) }}
                    />
                  )}
                  <Spacer />
                </HStack>
              ) : null}
            </VStack>
          )}
        </VStack>
    </HeroPage>
  )
}
