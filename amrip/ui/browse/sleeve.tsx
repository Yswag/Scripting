import { Button, HStack, Rectangle, Text, VStack, ZStack } from "scripting"
import type { MediaRef } from "../../services/catalog"
import type { AppController } from "../app/controller"
import { Cover } from "../shared/cover"
import type { MediaDownload } from "../shared/downloads"
import { MediaAction } from "../shared/media-action"
import { EDGE, fitTitle, inverted, paintOf } from "../shared/paint"
import { PlayDisc } from "../shared/play-button"
import { collectionRequest, pressPlay, songRequest, sourceOf, usePlayable, usePlaybackEnabled, usePlaybackStatus } from "../shared/playback"
import type { OpenRoute } from "../shared/route"
import type { SleeveContent } from "./home"

const GAP = 10
const MIN_TITLE = 130
const ARTIST = 36
const LINE_HEIGHT = 1.24
const ACTION = 76
const PLAY = 60

export interface SleeveLayout {
  width: number
  height: number
  top: number
  cover: number
  title: number
}

export function sleeveLayout(size: { width: number; height: number }, insets: { top: number; bottom: number }): SleeveLayout {
  const height = Math.round(size.height + insets.top + insets.bottom)
  const free = height - insets.top - insets.bottom - GAP
  const cover = Math.round(Math.max(0, Math.min(size.width, free - MIN_TITLE)))
  return { width: size.width, height, top: insets.top, cover, title: Math.round(Math.max(MIN_TITLE, free - cover)) }
}

function SleevePlay({ app, content }: { app: AppController; content: SleeveContent }) {
  const { media, route } = content
  const paint = inverted(paintOf(content.artwork))
  const enabled = usePlaybackEnabled(app)
  const isPlayable = usePlayable(app)
  if (media !== null) return isPlayable(media) ? <PlayDisc app={app} target={{ media }} request={songRequest(media)} paint={paint} size={PLAY} /> : null
  if (!enabled || route?.kind !== "collection") return null
  return <PlayDisc app={app} target={{ source: sourceOf(route.ref) }} request={collectionRequest(app, route.ref)} paint={paint} size={PLAY} />
}

function SleeveCover({ content, size, disabled, press }: { content: SleeveContent; size: { width: number; height: number }; disabled: boolean; press: () => void }) {
  return (
    <Button buttonStyle="plain" action={press} disabled={disabled} accessibilityLabel={content.title}>
      <HStack frame={size} contentShape="rect"><Cover artwork={content.artwork} size={size.height} /></HStack>
    </Button>
  )
}

function SongCover({ app, media, content, size }: { app: AppController; media: MediaRef; content: SleeveContent; size: { width: number; height: number } }) {
  const status = usePlaybackStatus(app, { media })
  return <SleeveCover content={content} size={size} disabled={false} press={() => { void pressPlay(app, status, songRequest(media)) }} />
}

export function Sleeve({ app, content, layout, download, open }: {
  app: AppController
  content: SleeveContent
  layout: SleeveLayout
  download: MediaDownload | null
  open: OpenRoute
}) {
  const paint = paintOf(content.artwork)
  const isPlayable = usePlayable(app)
  const { media, route } = content
  const { width, height } = layout
  const fit = fitTitle(content.title, { width: width - EDGE * 2 - (media === null ? 0 : ACTION), max: 120, min: 28, lines: 3 })
  const tallest = Math.floor((layout.title - GAP - ARTIST) / (fit.lineLimit * LINE_HEIGHT))
  const show = (): void => {
    if (route !== null) open(route)
  }
  return (
    <ZStack alignment="topLeading" frame={{ width, height }}>
      <Rectangle fill={paint.background} frame={{ width, height }} />
      <VStack spacing={0} alignment="leading" padding={{ top: layout.top }}>
        <ZStack alignment="bottomTrailing" frame={{ width, height: layout.cover }}>
          {media !== null && isPlayable(media)
            ? <SongCover app={app} media={media} content={content} size={{ width, height: layout.cover }} />
            : <SleeveCover content={content} size={{ width, height: layout.cover }} disabled={route === null} press={show} />}
          <VStack padding={{ trailing: EDGE + 2, bottom: 16 }}><SleevePlay app={app} content={content} /></VStack>
        </ZStack>
        <HStack alignment="top" spacing={12} padding={{ horizontal: EDGE, top: GAP }} frame={{ width, height: layout.title, alignment: "topLeading" }}>
          <Button buttonStyle="plain" action={show} disabled={route === null}>
            <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", minHeight: layout.title - GAP, alignment: "topLeading" }} contentShape="rect">
              <Text
                font={Math.min(fit.font, tallest)}
                lineLimit={fit.lineLimit}
                fontWeight="black"
                fontWidth="compressed"
                minScaleFactor={0.5}
                foregroundStyle={paint.ink}
              >
                {content.title}
              </Text>
              {content.artist === null ? null : <Text font="title3" fontWeight="semibold" lineLimit={1} foregroundStyle={paint.ink}>{content.artist}</Text>}
            </VStack>
          </Button>
          {media === null ? null : <MediaAction app={app} media={media} download={download} paint={paint} />}
        </HStack>
      </VStack>
    </ZStack>
  )
}
