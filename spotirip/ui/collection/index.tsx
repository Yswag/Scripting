import {
  Button,
  HStack,
  LazyVStack,
  ProgressView,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useState,
} from "scripting"
import {
  bytesToHex,
  fetchAlbum,
  fetchAlbumDetails,
  fetchArtist,
  fetchArtistOverview,
  fetchEpisode,
  fetchPlaylistDetails,
  spotifyUri,
} from "../../services/spotify"
import type {
  AlbumDetails,
  AlbumInfo,
  ArtistBrief,
  ArtistInfoFull,
  ArtistOverview,
  ArtistRelease,
  EpisodeInfo,
  ImageInfo,
  PlaylistDetails,
  SearchItem,
  SpotifySession,
  TrackInfo,
} from "../../services/spotify"
import { episodeTrack } from "../../services/download"
import type { QueueEntryInput } from "../../services/queue"
import { errorText, useAppState, type AppController } from "../app/controller"
import { startDownload } from "../app/pending-downloads"
import type { OpenRoute } from "../app/stack"
import { AvatarBadge, Cover } from "../shared/artwork"
import { combinedDownloadStatus, useDownloadStatus, type DownloadStatusLookup } from "../shared/download-status"
import {
  SPOTIFY_DANGER,
  SPOTIFY_GREEN,
  SPOTIFY_TEXT,
  SPOTIFY_TEXT_MUTED,
  SPOTIFY_TEXT_SUBTLE,
} from "../shared/theme"
import {
  DownloadStatusIcon,
  EmptyCard,
  MediaCard,
  PrimaryPillButton,
  SectionHeader,
  formatCompactCount,
  formatDuration,
  formatTotalDuration,
} from "../shared/ui"
import { PlayableTrackRow } from "../shared/play-button"
import { pressPlay, usePlaybackStatus } from "../shared/playback"
import { HeroPage } from "./hero-page"
import { focusIndex, trackRowKey, useTrackSelection, type TrackFocus, type TrackSelection } from "./selection"

type CollectionKind = "playlist" | "album" | "artist"

interface CollectionData {
  loading: boolean
  error: string
  title: string
  subtitle: string
  metaLine: string
  footerLine: string
  imageUrl: string
  accentHex: string
  artists: ArtistBrief[]
  tracks: SearchItem[]
  albums: ArtistRelease[]
  singles: ArtistRelease[]
}

function trackUri(track: TrackInfo): string {
  if (track.canonicalUri !== "") return track.canonicalUri
  if (track.gid.length === 16) return spotifyUri("track", track.gid)
  return ""
}

function trackArtists(track: TrackInfo): string {
  return track.artists.map((artist): string => artist.name).filter((name: string): boolean => name !== "").join(", ")
}

function bestImageUrl(images: ImageInfo[]): string {
  let best = ""
  let bestArea = -1
  for (const image of images) {
    if (image.fileId.length === 0) continue
    const area: number = image.width * image.height
    if (area > bestArea) {
      bestArea = area
      best = "https://i.scdn.co/image/" + bytesToHex(image.fileId)
    }
  }
  return best
}

function tracksFromSpclient(tracks: TrackInfo[], fallbackImage: string): SearchItem[] {
  const items: SearchItem[] = []
  for (const track of tracks) {
    const uri: string = trackUri(track)
    if (uri === "") continue
    items.push({
      kind: "track",
      uri,
      name: track.name !== "" ? track.name : uri.slice("spotify:track:".length),
      subtitle: trackArtists(track),
      imageUrl: fallbackImage,
      durationMs: track.duration,
    })
  }
  return items
}

function albumTypeLabel(albumType: string): string {
  const upper: string = albumType.toUpperCase()
  if (upper === "SINGLE") return "單曲"
  if (upper === "COMPILATION") return "精選輯"
  if (upper === "EP") return "EP"
  return "專輯"
}

function totalDurationMs(tracks: SearchItem[]): number {
  let total = 0
  for (const track of tracks) total += track.durationMs
  return total
}

async function loadCollection(
  session: SpotifySession,
  kind: CollectionKind,
  uri: string,
): Promise<Omit<CollectionData, "loading" | "error">> {
  if (kind === "playlist") {
    const details: PlaylistDetails = await fetchPlaylistDetails(session, uri)
    const parts: string[] = []
    if (details.owner !== "") parts.push(details.owner)
    if (details.tracks.length > 0) parts.push(String(details.tracks.length) + " 首")
    const ms: number = totalDurationMs(details.tracks)
    if (ms > 0) parts.push(formatTotalDuration(ms))
    return {
      title: details.name,
      subtitle: details.owner,
      metaLine: parts.join(" · "),
      footerLine: "",
      imageUrl: details.imageUrl,
      accentHex: details.accentHex,
      artists: [],
      tracks: details.tracks,
      albums: [],
      singles: [],
    }
  }
  if (kind === "album") {
    try {
      const album: AlbumDetails = await fetchAlbumDetails(session, uri)
      const parts: string[] = [albumTypeLabel(album.albumType)]
      if (album.year !== "") parts.push(album.year)
      if (album.tracks.length > 0) parts.push(String(album.tracks.length) + " 首")
      const ms: number = totalDurationMs(album.tracks)
      if (ms > 0) parts.push(formatTotalDuration(ms))
      const footerParts: string[] = []
      if (album.year !== "") footerParts.push(album.year)
      if (album.label !== "") footerParts.push(album.label)
      return {
        title: album.name,
        subtitle: album.artists.map((artist: ArtistBrief): string => artist.name).join(", "),
        metaLine: parts.join(" · "),
        footerLine: footerParts.join(" · "),
        imageUrl: album.imageUrl,
        accentHex: album.accentHex,
        artists: album.artists,
        tracks: album.tracks,
        albums: [],
        singles: [],
      }
    } catch {
      const album: AlbumInfo = await fetchAlbum(session, uri)
      const imageUrl: string = bestImageUrl(album.cover.concat(album.coverGroup))
      const tracks: TrackInfo[] = []
      for (const disc of album.discs) for (const track of disc.tracks) tracks.push(track)
      const year: string = album.date !== null && album.date.year > 0 ? String(album.date.year) : ""
      const parts: string[] = ["專輯"]
      if (year !== "") parts.push(year)
      if (tracks.length > 0) parts.push(String(tracks.length) + " 首")
      return {
        title: album.name,
        subtitle: album.artists.map((artist): string => artist.name).join(", "),
        metaLine: parts.join(" · "),
        footerLine: album.label,
        imageUrl,
        accentHex: "",
        artists: album.artists.map((artist): ArtistBrief => ({
          uri: artist.gid.length === 16 ? spotifyUri("artist", artist.gid) : "",
          name: artist.name,
          avatarUrl: "",
        })),
        tracks: tracksFromSpclient(tracks, imageUrl),
        albums: [],
        singles: [],
      }
    }
  }
  try {
    const artist: ArtistOverview = await fetchArtistOverview(session, uri)
    const listeners: string = artist.monthlyListeners > 0
      ? "每月 " + formatCompactCount(artist.monthlyListeners) + " 名聽眾"
      : "藝人"
    return {
      title: artist.name,
      subtitle: listeners,
      metaLine: listeners,
      footerLine: "",
      imageUrl: artist.imageUrl,
      accentHex: artist.accentHex,
      artists: [],
      tracks: artist.topTracks,
      albums: artist.albums,
      singles: artist.singles,
    }
  } catch {
    const artist: ArtistInfoFull = await fetchArtist(session, uri)
    const imageUrl: string = bestImageUrl(artist.portraitGroup.concat(artist.portrait))
    return {
      title: artist.name,
      subtitle: "藝人",
      metaLine: "藝人",
      footerLine: "",
      imageUrl,
      accentHex: "",
      artists: [],
      tracks: tracksFromSpclient(artist.topTracks, ""),
      albums: [],
      singles: [],
    }
  }
}

export function CollectionScreen({
  app,
  kind,
  uri,
  previewTitle = "",
  previewSubtitle = "",
  previewImageUrl = "",
  previewAccentHex = "",
  focus,
  open,
}: {
  app: AppController
  kind: CollectionKind
  uri: string
  previewTitle?: string
  previewSubtitle?: string
  previewImageUrl?: string
  previewAccentHex?: string
  focus?: TrackFocus
  open: OpenRoute
}) {
  const state = useAppState(app)
  const [data, setData] = useState<CollectionData>({
    loading: true,
    error: "",
    title: previewTitle,
    subtitle: previewSubtitle,
    metaLine: previewSubtitle,
    footerLine: "",
    imageUrl: previewImageUrl,
    accentHex: previewAccentHex,
    artists: [],
    tracks: [],
    albums: [],
    singles: [],
  })

  useEffect(() => {
    let cancelled = false
    setData({
      loading: true,
      error: "",
      title: previewTitle,
      subtitle: previewSubtitle,
      metaLine: previewSubtitle,
      footerLine: "",
      imageUrl: previewImageUrl,
      accentHex: previewAccentHex,
      artists: [],
      tracks: [],
      albums: [],
      singles: [],
    })
    void (async (): Promise<void> => {
      try {
        const session: SpotifySession = await app.session()
        const loaded = await loadCollection(session, kind, uri)
        if (!cancelled) setData({ loading: false, error: "", ...loaded })
      } catch (failure) {
        if (!cancelled) {
          setData((prev: CollectionData): CollectionData => ({
            ...prev,
            loading: false,
            error: errorText(failure),
          }))
        }
      }
    })()
    return (): void => { cancelled = true }
  }, [kind, uri])

  const groupedEntry = (item: SearchItem): QueueEntryInput => ({
    link: item.uri,
    title: item.name,
    subtitle: item.subtitle !== "" ? item.subtitle : data.subtitle,
    imageUrl: item.imageUrl !== "" ? item.imageUrl : data.imageUrl,
    groupKey: uri,
    groupTitle: data.title,
    groupSubtitle: data.subtitle,
    groupImageUrl: data.imageUrl,
  })

  const enqueueCollection = (): void => {
    if (data.tracks.length === 0) {
      startDownload(app, open, [{
        link: uri,
        title: data.title,
        subtitle: data.subtitle,
        imageUrl: data.imageUrl,
      }])
      return
    }
    startDownload(app, open, data.tracks.map(groupedEntry))
  }

  const enqueueTrack = (item: SearchItem): void => {
    const { link, title, subtitle, imageUrl }: QueueEntryInput = groupedEntry(item)
    startDownload(app, open, [kind === "album" ? groupedEntry(item) : { link, title, subtitle, imageUrl }])
  }

  const statusOf: DownloadStatusLookup = useDownloadStatus(state.queue, state.saved)
  const collectionStatus = data.tracks.length > 0
    ? combinedDownloadStatus(data.tracks.map((item: SearchItem) => statusOf(item.uri)))
    : statusOf(uri)
  const selection: TrackSelection = useTrackSelection(data.tracks, statusOf, focus)
  const focused: number = focusIndex(data.tracks, focus)
  const downloadSelected = (): void => {
    startDownload(app, open, selection.chosen.map(groupedEntry))
    selection.finish()
  }
  const primaryArtist: ArtistBrief | undefined = data.artists[0]
  const coverSize: number = kind === "artist" ? 184 : 212
  const heroHeight: number = kind === "artist" ? 390 : 440

  return (
    <HeroPage
      title={data.title}
      imageUrl={data.imageUrl}
      accentHex={data.accentHex}
      heroHeight={heroHeight}
      collapseAt={coverSize + 26}
      downloadTitle="下載全部"
      onDownload={data.tracks.length > 0 ? enqueueCollection : undefined}
      selection={kind !== "artist" ? selection : undefined}
      onDownloadSelected={downloadSelected}
      focusRow={focused >= 0 ? trackRowKey(data.tracks[focused], focused) : null}
    >
        <VStack alignment="leading" spacing={0} padding={{ bottom: 36 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <VStack alignment="leading" spacing={16} padding={{ top: 18, horizontal: 16, bottom: 14 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <HStack frame={{ maxWidth: "infinity" }}>
                <Spacer />
                <ZStack shadow={{ color: "rgba(0,0,0,0.45)", radius: 18, x: 0, y: 10 }}>
                  <Cover
                    url={data.imageUrl}
                    size={coverSize}
                    radius={kind === "artist" ? coverSize / 2 : 8}
                    circle={kind === "artist"}
                    icon={kind === "artist" ? "person.fill" : "music.note"}
                  />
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
                  {data.title !== "" ? data.title : "載入中"}
                </Text>

                {kind === "album" && primaryArtist !== undefined ? (
                  <Button
                    buttonStyle="plain"
                    disabled={primaryArtist.uri === ""}
                    action={() => {
                      if (primaryArtist.uri === "") return
                      open({
                        kind: "artist",
                        uri: primaryArtist.uri,
                        title: primaryArtist.name,
                        imageUrl: primaryArtist.avatarUrl,
                      })
                    }}
                  >
                    <HStack spacing={8} contentShape="rect">
                      <AvatarBadge name={primaryArtist.name} url={primaryArtist.avatarUrl} size={22} />
                      <Text font="subheadline" fontWeight="semibold" foregroundStyle={SPOTIFY_TEXT} lineLimit={1}>
                        {data.subtitle}
                      </Text>
                    </HStack>
                  </Button>
                ) : null}

                {data.metaLine !== "" ? (
                  <Text font="footnote" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
                    {data.metaLine}
                  </Text>
                ) : null}
              </VStack>

              <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                <PrimaryPillButton
                  title={kind === "artist" ? "下載熱門" : "下載全部"}
                  systemImage="arrow.down.circle.fill"
                  disabled={data.loading || data.tracks.length === 0 || selection.active}
                  action={enqueueCollection}
                />
                {collectionStatus !== null ? <DownloadStatusIcon status={collectionStatus} /> : null}
                <Spacer />
              </HStack>
          </VStack>

          {data.loading && data.tracks.length === 0 ? (
            <HStack padding={{ vertical: 36 }} frame={{ maxWidth: "infinity" }}>
              <Spacer />
              <ProgressView tint={SPOTIFY_GREEN} />
              <Spacer />
            </HStack>
          ) : data.error !== "" ? (
            <Text font="footnote" foregroundStyle={SPOTIFY_DANGER} padding={{ horizontal: 16, vertical: 16 }}>
              {data.error}
            </Text>
          ) : (
            <VStack alignment="leading" spacing={22} padding={{ top: 4 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              {data.tracks.length > 0 ? (
                <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  {kind === "artist" ? <SectionHeader title="熱門" /> : null}
                  <LazyVStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                    {data.tracks.map((item: SearchItem, index: number) => (
                      <VStack key={trackRowKey(item, index)} spacing={0} frame={{ maxWidth: "infinity" }}>
                        <PlayableTrackRow
                          app={app}
                          open={open}
                          items={data.tracks}
                          item={item}
                          trackNumber={kind === "album" ? index + 1 : undefined}
                          showCover={kind !== "album"}
                          status={statusOf(item.uri)}
                          selection={selection.rowOf(item)}
                          onDownload={() => enqueueTrack(item)}
                        />
                      </VStack>
                    ))}
                  </LazyVStack>
                </VStack>
              ) : (
                <EmptyCard icon="music.note" title="沒有曲目" />
              )}

              {kind === "artist" && data.albums.length > 0 ? (
                <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  <SectionHeader title="專輯" />
                  <ScrollView axes="horizontal" scrollIndicator="hidden">
                    <HStack spacing={14} padding={{ horizontal: 16 }}>
                      {data.albums.slice(0, 12).map((release: ArtistRelease) => (
                        <MediaCard
                          key={release.uri}
                          title={release.name}
                          subtitle={release.year}
                          imageUrl={release.imageUrl}
                          action={() => open({
                            kind: "album",
                            uri: release.uri,
                            title: release.name,
                            subtitle: data.title,
                            imageUrl: release.imageUrl,
                          })}
                        />
                      ))}
                    </HStack>
                  </ScrollView>
                </VStack>
              ) : null}

              {kind === "artist" && data.singles.length > 0 ? (
                <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  <SectionHeader title="單曲與 EP" />
                  <ScrollView axes="horizontal" scrollIndicator="hidden">
                    <HStack spacing={14} padding={{ horizontal: 16 }}>
                      {data.singles.slice(0, 12).map((release: ArtistRelease) => (
                        <MediaCard
                          key={release.uri}
                          title={release.name}
                          subtitle={release.year}
                          imageUrl={release.imageUrl}
                          action={() => open({
                            kind: "album",
                            uri: release.uri,
                            title: release.name,
                            subtitle: data.title,
                            imageUrl: release.imageUrl,
                          })}
                        />
                      ))}
                    </HStack>
                  </ScrollView>
                </VStack>
              ) : null}

              {data.footerLine !== "" ? (
                <Text font="caption" foregroundStyle={SPOTIFY_TEXT_SUBTLE} padding={{ horizontal: 16, top: 4 }}>
                  {data.footerLine}
                </Text>
              ) : null}
            </VStack>
          )}
        </VStack>
    </HeroPage>
  )
}

export function EpisodeScreen({
  app,
  uri,
  previewTitle = "",
  previewSubtitle = "",
  previewImageUrl = "",
  open,
}: {
  app: AppController
  uri: string
  previewTitle?: string
  previewSubtitle?: string
  previewImageUrl?: string
  open: OpenRoute
}) {
  const state = useAppState(app)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>("")
  const [title, setTitle] = useState<string>(previewTitle)
  const [show, setShow] = useState<string>(previewSubtitle)
  const [duration, setDuration] = useState<number>(0)
  const [imageUrl, setImageUrl] = useState<string>(previewImageUrl)

  const enqueueEpisode = (): void => {
    startDownload(app, open, [{ link: uri, title, subtitle: show, imageUrl }])
  }

  useEffect(() => {
    let cancelled = false
    void (async (): Promise<void> => {
      try {
        const session: SpotifySession = await app.session()
        const episode: EpisodeInfo = await fetchEpisode(session, uri)
        const track: TrackInfo = episodeTrack(episode, uri)
        if (cancelled) return
        setTitle(episode.name)
        setShow(track.artists.length > 0 ? track.artists[0].name : "")
        setDuration(track.duration)
        const album = track.album
        const best: string = album !== null ? bestImageUrl(album.coverGroup.concat(album.cover)) : ""
        if (best !== "") setImageUrl(best)
        setLoading(false)
      } catch (failure) {
        if (cancelled) return
        setError(errorText(failure))
        setLoading(false)
      }
    })()
    return (): void => { cancelled = true }
  }, [uri])

  const statusOf: DownloadStatusLookup = useDownloadStatus(state.queue, state.saved)
  const status = statusOf(uri)
  const playStatus = usePlaybackStatus(app, uri)
  const playEpisode = (): void => {
    if (!app.state().signedIn) {
      open({ kind: "login" })
      return
    }
    const titleText: string = title !== "" ? title : uri
    void pressPlay(app, playStatus, {
      source: null,
      lead: { link: uri, title: titleText, artist: show, imageUrl },
      tracks: async () => [{ link: uri, title: titleText, artist: show, imageUrl }],
    })
  }

  return (
    <HeroPage
      title={title}
      imageUrl={imageUrl}
      accentHex=""
      heroHeight={410}
      collapseAt={224}
      downloadTitle="下載"
      onDownload={enqueueEpisode}
    >
        <VStack alignment="leading" spacing={16} padding={{ bottom: 32 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <VStack alignment="leading" spacing={16} padding={{ top: 20, horizontal: 16, bottom: 12 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Button buttonStyle="plain" frame={{ maxWidth: "infinity" }} accessibilityLabel="播放單集" action={playEpisode}>
                <VStack alignment="leading" spacing={16} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
                  <HStack frame={{ maxWidth: "infinity" }}>
                    <Spacer />
                    <ZStack shadow={{ color: "rgba(0,0,0,0.45)", radius: 18, x: 0, y: 10 }}>
                      <Cover url={imageUrl} size={196} radius={10} />
                    </ZStack>
                    <Spacer />
                  </HStack>
                  <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                    <Text
                      font="title2"
                      fontWeight="bold"
                      foregroundStyle={SPOTIFY_TEXT}
                      lineLimit={3}
                      fixedSize={{ horizontal: false, vertical: true }}
                    >
                      {title !== "" ? title : "載入中"}
                    </Text>
                    {show !== "" ? (
                      <Text font="subheadline" fontWeight="medium" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
                        {show}
                      </Text>
                    ) : null}
                    {duration > 0 ? (
                      <Text font="footnote" foregroundStyle={SPOTIFY_TEXT_SUBTLE} monospacedDigit>
                        {formatDuration(duration)}
                      </Text>
                    ) : null}
                  </VStack>
                </VStack>
              </Button>
              <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                <PrimaryPillButton
                  title="下載單集"
                  systemImage="arrow.down.circle.fill"
                  disabled={loading && title === ""}
                  action={enqueueEpisode}
                />
                {status !== null ? <DownloadStatusIcon status={status} /> : null}
                <Spacer />
              </HStack>
          </VStack>

          {loading ? (
            <HStack padding={{ vertical: 20 }} frame={{ maxWidth: "infinity" }}>
              <Spacer />
              <ProgressView tint={SPOTIFY_GREEN} />
              <Spacer />
            </HStack>
          ) : error !== "" ? (
            <Text font="footnote" foregroundStyle={SPOTIFY_DANGER} padding={{ horizontal: 16 }}>
              {error}
            </Text>
          ) : null}
        </VStack>
    </HeroPage>
  )
}
