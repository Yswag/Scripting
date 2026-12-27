import { Button, HStack, Image, LazyVStack, ProgressView, Rectangle, ScrollView, ScrollViewReader, Spacer, Text, VStack, ZStack, useEffect, useObservable, useRef, type Color, type ScrollViewProxy, type VirtualNode } from "scripting"
import type { ArtistRef, Artwork, Collection, CollectionRef, MediaRef } from "../../services/catalog"
import { mediaKey } from "../../services/media-key"
import type { PlayRequest } from "../../services/playback"
import type { AppController } from "../app/controller"
import { useStrings } from "../i18n"
import { AudioBadge, headerLabels, trackLabels, type AudioLabel } from "../shared/audio-badge"
import { setBarAction, useHasBottomBar } from "../shared/bottom-bar"
import { MosaicCover } from "../shared/collection-cover"
import { Cover } from "../shared/cover"
import { isRunningStage, useDownloadIndex } from "../shared/downloads"
import { useLoad } from "../shared/loading"
import { SELECTION } from "../shared/motion"
import { EDGE, fitTitle, paintOf, SCREEN_WIDTH, type Paint } from "../shared/paint"
import { GLASS_BUTTON, PLAIN_TOP_EDGE } from "../shared/platform"
import { sourceOf, usePlayable } from "../shared/playback"
import { isDownloadable } from "../shared/queue"
import type { OpenRoute } from "../shared/route"
import { ACTIONS_HEIGHT, CollectionActions } from "./actions"
import { DownloadButton } from "./download-button"
import { TrackRow, type TrackMode } from "./track-row"

function Header({ target, mosaic, artists, count, paint, open, onVisible, children }: {
  target: CollectionRef
  mosaic: Artwork[]
  artists: ArtistRef[]
  count: string | null
  paint: Paint
  open: OpenRoute
  onVisible: (visible: boolean) => void
  children: VirtualNode | null
}) {
  const width = SCREEN_WIDTH - EDGE * 2
  const artist = artists[0]
  const name = target.artist === null ? null : <Text font="title3" fontWeight="semibold" lineLimit={1} foregroundStyle={paint.ink}>{target.artist}</Text>
  return (
    <VStack spacing={0} alignment="leading" onAppear={() => onVisible(true)} onDisappear={() => onVisible(false)}>
      {target.artwork === null ? <MosaicCover tiles={mosaic} size={SCREEN_WIDTH} /> : <Cover artwork={target.artwork} size={SCREEN_WIDTH} />}
      <VStack alignment="leading" spacing={4} padding={{ horizontal: EDGE, top: 12, bottom: 8 }} frame={{ width: SCREEN_WIDTH, alignment: "leading" }}>
        <Text
          {...fitTitle(target.title, { width, max: 84, min: 32 })}
          fontWeight="black"
          fontWidth="compressed"
          minScaleFactor={0.6}
          foregroundStyle={paint.ink}
        >
          {target.title}
        </Text>
        <HStack spacing={12} frame={{ width, minHeight: 44 }}>
          {name === null || artist === undefined ? name : (
            <Button buttonStyle="plain" action={() => open({ kind: "artist", artist })}>
              <HStack spacing={6} frame={{ minHeight: 44 }} contentShape="rect">
                {name}
                <Image systemName="chevron.right" font="footnote" fontWeight="bold" foregroundStyle={paint.ink} />
              </HStack>
            </Button>
          )}
          <Spacer minLength={0} />
          <HStack spacing={4}>
            {headerLabels(target.audioTraits).map(label => <AudioBadge key={label} label={label} ink={paint.ink} />)}
          </HStack>
          <Text font="subheadline" fontWeight="semibold" monospacedDigit fixedSize contentTransition="numericText" foregroundStyle={paint.ink} accessibilityHidden={count === null}>{count ?? " "}</Text>
        </HStack>
      </VStack>
      {children}
    </VStack>
  )
}

function labelsOf(media: MediaRef): AudioLabel[] {
  return media.type === "song" ? trackLabels(media.audioTraits) : []
}

function hasSeveralDiscs(items: MediaRef[]): boolean {
  return items.every(media => media.discNumber !== undefined) && new Set(items.map(media => media.discNumber)).size > 1
}

function DiscHeading({ disc, ink }: { disc: number; ink: Color }) {
  return (
    <Text
      font={28}
      fontWeight="black"
      fontWidth="compressed"
      foregroundStyle={ink}
      padding={{ horizontal: EDGE, top: 20, bottom: 4 }}
      frame={{ width: SCREEN_WIDTH, alignment: "leading" }}
      accessibilityAddTraits="isHeader"
    >
      {`CD ${disc}`}
    </Text>
  )
}

function focusPosition(items: MediaRef[], focus: string | null): number {
  return focus === null ? -1 : items.findIndex(media => media.id === focus || media.catalogId === focus)
}

function rowKey(media: MediaRef, position: number): string {
  return `${position}:${media.id}`
}

function ScrollToRow({ proxy, row }: { proxy: ScrollViewProxy; row: string }) {
  useEffect(() => {
    const timer = setTimeout(() => proxy.scrollTo(row, "center"), 50)
    return () => clearTimeout(timer)
  }, [row])
  return <VStack frame={{ height: 0 }} />
}

export function CollectionScreen({ app, target, focus, open, initiallySelecting = false }: {
  app: AppController
  target: CollectionRef
  focus: string | null
  open: OpenRoute
  initiallySelecting?: boolean
}) {
  const t = useStrings()
  const opening = useRef<Promise<Collection> | null>(null)
  const { state, retry } = useLoad<Collection>(async (_signal, publish) => {
    const { catalog } = await app.engine()
    const loading = catalog.open(target, undefined, publish)
    opening.current = loading
    return loading
  }, [target.id])
  const exclusion = useObservable<ReadonlySet<number> | null>(initiallySelecting ? new Set<number>() : null)
  const collapsed = useObservable<boolean>(initiallySelecting)
  const headerVisible = useRef<boolean>(true)
  const excluded = exclusion.value
  const downloadFor = useDownloadIndex(app)
  const isPlayable = usePlayable(app)
  const hasBar = useHasBottomBar(app)

  const collection = state.status === "ready" ? state.value : null
  const ref = collection?.ref ?? target
  const paint = paintOf(ref.artwork ?? target.artwork)
  const items = collection?.items ?? []
  const complete = collection?.complete === true
  const splitDiscs = target.type === "album" && hasSeveralDiscs(items)
  const focused = focusPosition(items, focus)
  const selecting = excluded !== null
  const shared = trackLabels(ref.audioTraits).join()
  const headerCovers = items.every(media => media.type !== "song" || labelsOf(media).join() === shared)

  const isPending = (media: MediaRef): boolean => {
    if (!isDownloadable(media) || !media.playable) return false
    const stage = downloadFor(media)?.stage
    return stage === undefined || stage === "failed" || stage === "cancelled"
  }
  const pending = items.filter(isPending)
  const chosen = items.filter((media, position) => isPending(media) && excluded?.has(position) !== true)
  const allChosen = chosen.length === pending.length
  const running = items.flatMap(media => {
    const download = downloadFor(media)
    return download !== null && download.item !== null && isRunningStage(download.stage) ? [download.item.id] : []
  })

  const source = sourceOf(target)
  const allTracks = async (): Promise<MediaRef[]> => complete ? items : (await opening.current)?.items ?? items
  const requestFrom = (lead: MediaRef | null): PlayRequest => ({ source, lead, tracks: allTracks })

  const begin = (): void => {
    collapsed.setValue(headerVisible.current === true)
    void withAnimation(SELECTION, () => exclusion.setValue(new Set<number>()))
  }
  const finish = (): void => {
    collapsed.setValue(false)
    void withAnimation(SELECTION, () => exclusion.setValue(null))
  }
  const noteHeader = (visible: boolean): void => {
    headerVisible.current = visible
    if (visible && exclusion.value !== null && !collapsed.value) collapsed.setValue(true)
  }
  const toggleAll = (): void => {
    const next = allChosen ? new Set(items.map((_, position) => position)) : new Set<number>()
    void withAnimation(SELECTION, () => exclusion.setValue(next))
  }
  const toggle = (position: number): void => {
    void withAnimation(SELECTION, () => {
      const next = new Set(exclusion.value ?? [])
      if (!next.delete(position)) next.add(position)
      exclusion.setValue(next)
    })
  }
  const count = !complete || items.length === 0 ? null : selecting ? t.collection.selected(chosen.length) : t.collection.songs(items.length)
  const modeOf = (media: MediaRef, position: number): TrackMode => {
    if (excluded === null) return "play"
    return isPending(media) ? { selected: !excluded.has(position), toggle: () => toggle(position) } : "locked"
  }
  const downloadChosen = (): void => {
    app.download(chosen)
    finish()
  }

  useEffect(() => {
    if (hasBar) setBarAction(selecting && complete ? { count: chosen.length, paint, press: downloadChosen } : null)
  }, [hasBar, selecting, complete, chosen.map(mediaKey).join(), String(paint.ink)])
  useEffect(() => () => setBarAction(null), [])

  return (
    <ZStack
      navigationBarTitleDisplayMode="inline"
      navigationBarBackButtonHidden={selecting}
      toolbarBackgroundVisibility={{ visibility: "hidden", bars: ["navigationBar"] }}
      toolbarVisibility={{ visibility: selecting ? "hidden" : "visible", bars: ["tabBar"] }}
      toolbar={{
        topBarLeading: selecting ? <Button key={allChosen ? "deselect-all" : "select-all"} title={allChosen ? t.collection.deselectAll : t.collection.selectAll} disabled={!complete || pending.length === 0} action={toggleAll} /> : undefined,
        topBarTrailing: selecting
          ? <Button title={t.common.done} action={finish} />
          : complete && pending.length > 1 ? <Button title={t.collection.select} action={begin} /> : undefined,
        bottomBar: selecting && complete && !hasBar && chosen.length > 0 ? <DownloadButton count={chosen.length} paint={paint} press={downloadChosen} /> : undefined,
      }}
    >
      <Rectangle fill={paint.background} ignoresSafeArea />
      <ScrollView ignoresSafeArea={{ edges: "top" }} scrollIndicator="hidden" {...PLAIN_TOP_EDGE}>
        <ScrollViewReader>
          {(proxy: ScrollViewProxy) => (
            <LazyVStack spacing={0}>
              {focused === -1 ? null : <ScrollToRow proxy={proxy} row={rowKey(items[focused], focused)} />}
              <Header target={ref} mosaic={collection?.mosaic ?? []} artists={collection?.artists ?? []} count={count} paint={paint} open={open} onVisible={noteHeader}>
                {items.length === 0 ? null : !complete ? (
                  <VStack frame={{ width: SCREEN_WIDTH, height: ACTIONS_HEIGHT }} opacity={selecting ? 0 : 1}>
                    <ProgressView tint={paint.ink} />
                  </VStack>
                ) : (
                  <CollectionActions
                    app={app}
                    source={source}
                    request={requestFrom(null)}
                    pending={pending}
                    running={running}
                    paint={paint}
                    canPlay={items.some(isPlayable)}
                    canDownload={items.some(media => isDownloadable(media) && media.playable)}
                    hidden={selecting}
                  />
                )}
              </Header>
              {state.status === "loading" ? <ProgressView tint={paint.ink} padding={32} /> : null}
              {state.status === "failed" ? (
                <VStack spacing={12} padding={32}>
                  <Text foregroundStyle={paint.ink} multilineTextAlignment="center">{state.message}</Text>
                  <Button title={t.common.retry} buttonStyle={GLASS_BUTTON} action={retry} />
                </VStack>
              ) : null}
              {items.map((media, position) => (
                <VStack
                  key={rowKey(media, position)}
                  spacing={0}
                  offset={{ x: 0, y: collapsed.value ? -ACTIONS_HEIGHT : 0 }}
                  animation={{ animation: SELECTION, value: collapsed.value }}
                >
                  {splitDiscs && media.discNumber !== undefined && media.discNumber !== items[position - 1]?.discNumber
                    ? <DiscHeading disc={media.discNumber} ink={paint.ink} />
                    : null}
                  <TrackRow
                    app={app}
                    media={media}
                    number={splitDiscs ? media.trackNumber ?? position + 1 : position + 1}
                    leading={target.type === "playlist" ? "cover" : "number"}
                    showArtist={media.artist !== null && media.artist !== ref.artist}
                    audioLabels={headerCovers ? [] : labelsOf(media)}
                    download={downloadFor(media)}
                    paint={paint}
                    mode={modeOf(media, position)}
                    request={requestFrom(media)}
                  />
                </VStack>
              ))}
            </LazyVStack>
          )}
        </ScrollViewReader>
      </ScrollView>
    </ZStack>
  )
}
