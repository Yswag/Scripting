import {
  HStack,
  LazyVStack,
  ProgressView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import { fetchShowDetails, fetchShowEpisodes } from "../../services/spotify"
import type { EpisodeItem, EpisodePage, SearchItem, ShowDetails, SpotifySession } from "../../services/spotify"
import type { QueueEntryInput } from "../../services/queue"
import { errorText, useAppState, type AppController } from "../app/controller"
import { startDownload } from "../app/pending-downloads"
import type { OpenRoute } from "../app/stack"
import { Cover } from "../shared/artwork"
import { useDownloadStatus, type DownloadStatusLookup } from "../shared/download-status"
import { SPOTIFY_DANGER, SPOTIFY_GREEN, SPOTIFY_TEXT, SPOTIFY_TEXT_MUTED } from "../shared/theme"
import { EmptyCard, SecondaryPillButton, formatDate } from "../shared/ui"
import { PlayableTrackRow } from "../shared/play-button"
import { HeroPage } from "./hero-page"
import { trackRowKey, useTrackSelection, type TrackSelection } from "./selection"

const PAGE_SIZE: number = 50
const HERO_COVER_SIZE: number = 212

interface EpisodeList {
  items: EpisodeItem[]
  total: number
  nextOffset: number | null
}

export function appendEpisodes(list: EpisodeList, page: EpisodePage): EpisodeList {
  const known: Set<string> = new Set<string>(list.items.map((item: EpisodeItem): string => item.uri))
  const added: EpisodeItem[] = page.items.filter((item: EpisodeItem): boolean => !known.has(item.uri))
  return { items: list.items.concat(added), total: page.total, nextOffset: page.nextOffset }
}

const EMPTY_LIST: EpisodeList = { items: [], total: 0, nextOffset: 0 }

export function ShowScreen({
  app,
  uri,
  previewTitle = "",
  previewPublisher = "",
  previewImageUrl = "",
  previewAccentHex = "",
  open,
}: {
  app: AppController
  uri: string
  previewTitle?: string
  previewPublisher?: string
  previewImageUrl?: string
  previewAccentHex?: string
  open: OpenRoute
}) {
  const state = useAppState(app)
  const [show, setShow] = useState<ShowDetails>({
    uri,
    name: previewTitle,
    publisher: previewPublisher,
    imageUrl: previewImageUrl,
    accentHex: previewAccentHex,
  })
  const [list, setList] = useState<EpisodeList>(EMPTY_LIST)
  const [error, setError] = useState<string>("")
  const request = useRef<number>(0)
  const busy = useRef<boolean>(false)

  const loadPage = async (offset: number): Promise<void> => {
    if (offset > 0 && busy.current === true) return
    const id: number = (request.current ?? 0) + 1
    request.current = id
    busy.current = true
    setError("")
    try {
      const session: SpotifySession = await app.session()
      const page: EpisodePage = await fetchShowEpisodes(session, uri, offset, PAGE_SIZE)
      if (request.current !== id) return
      setList((current: EpisodeList): EpisodeList => appendEpisodes(offset === 0 ? EMPTY_LIST : current, page))
    } catch (failure) {
      if (request.current === id) setError(errorText(failure))
    } finally {
      if (request.current === id) busy.current = false
    }
  }

  const loadDetails = async (): Promise<void> => {
    try {
      const details: ShowDetails = await fetchShowDetails(await app.session(), uri)
      setShow((current: ShowDetails): ShowDetails => ({
        ...details,
        imageUrl: details.imageUrl !== "" ? details.imageUrl : current.imageUrl,
        accentHex: details.accentHex !== "" ? details.accentHex : current.accentHex,
      }))
    } catch {}
  }

  const reload = async (): Promise<void> => {
    await Promise.all([loadDetails(), loadPage(0)])
  }

  useEffect(() => {
    void reload()
    return (): void => { request.current = (request.current ?? 0) + 1 }
  }, [uri])

  const title: string = show.name !== "" ? show.name : (list.items[0]?.subtitle ?? "")
  const entryOf = (item: SearchItem): QueueEntryInput => ({
    link: item.uri,
    title: item.name,
    subtitle: title,
    imageUrl: item.imageUrl !== "" ? item.imageUrl : show.imageUrl,
    groupKey: uri,
    groupTitle: title,
    groupSubtitle: show.publisher,
    groupImageUrl: show.imageUrl,
  })

  const statusOf: DownloadStatusLookup = useDownloadStatus(state.queue, state.saved)
  const selection: TrackSelection = useTrackSelection(list.items, statusOf)
  const downloadSelected = (): void => {
    startDownload(app, open, selection.chosen.map(entryOf))
    selection.finish()
  }

  const { nextOffset } = list
  const metaParts: string[] = []
  if (show.publisher !== "" && show.publisher !== title) metaParts.push(show.publisher)
  if (list.total > 0) metaParts.push(list.total.toLocaleString("en-US") + " 集")

  const footer = error !== "" ? (
    <VStack key="error" spacing={12} padding={{ horizontal: 16, vertical: 20 }} frame={{ maxWidth: "infinity" }}>
      <Text font="footnote" foregroundStyle={SPOTIFY_DANGER}>{error}</Text>
      <SecondaryPillButton title="重試" systemImage="arrow.clockwise" action={() => { void loadPage(nextOffset ?? 0) }} />
    </VStack>
  ) : nextOffset !== null ? (
    <HStack
      key={"more-" + String(nextOffset)}
      padding={{ vertical: 24 }}
      frame={{ maxWidth: "infinity" }}
      onAppear={() => { if (nextOffset > 0) void loadPage(nextOffset) }}
    >
      <Spacer />
      <ProgressView tint={SPOTIFY_GREEN} />
      <Spacer />
    </HStack>
  ) : list.items.length === 0 ? (
    <EmptyCard key="empty" icon="mic" title="沒有單集" />
  ) : null

  return (
    <HeroPage
      title={title}
      imageUrl={show.imageUrl}
      accentHex={show.accentHex}
      heroHeight={440}
      collapseAt={HERO_COVER_SIZE + 26}
      selection={selection}
      selectionUnit="集"
      onDownloadSelected={downloadSelected}
      onReload={reload}
    >
      <VStack alignment="leading" spacing={0} padding={{ bottom: 36 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <VStack alignment="leading" spacing={16} padding={{ top: 18, horizontal: 16, bottom: 14 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <HStack frame={{ maxWidth: "infinity" }}>
            <Spacer />
            <ZStack shadow={{ color: "rgba(0,0,0,0.45)", radius: 18, x: 0, y: 10 }}>
              <Cover url={show.imageUrl} size={HERO_COVER_SIZE} radius={8} icon="mic.fill" />
            </ZStack>
            <Spacer />
          </HStack>
          <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <Text
              font="title2"
              fontWeight="bold"
              foregroundStyle={SPOTIFY_TEXT}
              lineLimit={2}
              fixedSize={{ horizontal: false, vertical: true }}
            >
              {title !== "" ? title : "載入中"}
            </Text>
            {metaParts.length > 0 ? (
              <Text font="footnote" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
                {metaParts.join(" · ")}
              </Text>
            ) : null}
          </VStack>
        </VStack>

        <LazyVStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {list.items.map((item: EpisodeItem, index: number) => (
            <PlayableTrackRow
              key={trackRowKey(item, index)}
              app={app}
              open={open}
              items={list.items}
              item={{ ...item, subtitle: formatDate(item.publishedAt) }}
              showCover={false}
              titleLines={2}
              status={statusOf(item.uri)}
              selection={selection.rowOf(item)}
              onDownload={() => startDownload(app, open, [entryOf(item)])}
            />
          ))}
          {footer}
        </LazyVStack>
      </VStack>
    </HeroPage>
  )
}
