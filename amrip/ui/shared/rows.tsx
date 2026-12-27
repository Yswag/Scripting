import { Button, Group, HStack, Image, ProgressView, Rectangle, Spacer, Text, VStack, type VirtualNode } from "scripting"
import type { BrowseItem, MediaRef } from "../../services/catalog"
import { mediaKey } from "../../services/media-key"
import type { AppController } from "../app/controller"
import { useStrings, type Strings } from "../i18n"
import { CollectionCover } from "./collection-cover"
import { Cover } from "./cover"
import type { DownloadIndex, MediaDownload } from "./downloads"
import type { Pages } from "./loading"
import { MediaAction } from "./media-action"
import { EDGE } from "./paint"
import { PlayableCover } from "./play-button"
import { pressPlay, songRequest, usePlayable, usePlaybackStatus } from "./playback"
import { isDownloadable } from "./queue"
import { albumRouteOf, type OpenRoute } from "./route"

const COVER = 52
const ROW_PADDING = { leading: EDGE, trailing: EDGE - 8, vertical: 7 }
const LABEL_PADDING = { leading: EDGE, vertical: 7 }

function Caption({ title, subtitle }: { title: string; subtitle: string | null }) {
  return (
    <HStack spacing={0} frame={{ minHeight: COVER }} contentShape="rect">
      <VStack alignment="leading" spacing={2}>
        <Text font="body" fontWeight="semibold" lineLimit={1} foregroundStyle="label">{title}</Text>
        {subtitle === null || subtitle === "" ? null : <Text font="subheadline" lineLimit={1} foregroundStyle="secondaryLabel">{subtitle}</Text>}
      </VStack>
      <Spacer minLength={8} />
    </HStack>
  )
}

function typeOf(item: BrowseItem, t: Strings): string {
  if (item.kind === "artist") return t.types.artist
  if (item.kind === "collection") return t.types[item.collection.type]
  return item.media.type === "song" ? t.types.song : t.types.video
}

function subtitleOf(item: BrowseItem, showType: boolean, t: Strings): string | null {
  const name = item.kind === "media" ? item.media.artist : item.kind === "collection" ? item.collection.artist : null
  return showType ? [typeOf(item, t), name].filter(part => part !== null && part !== "").join(" · ") : name
}

function PlayRow({ app, media, subtitle, open }: { app: AppController; media: MediaRef; subtitle: string | null; open: OpenRoute }) {
  const t = useStrings().media
  const status = usePlaybackStatus(app, { media })
  const route = albumRouteOf(media)
  const menu = route === null ? undefined : {
    menuItems: <Group><Button title={t.goToAlbum} systemImage="square.stack" action={() => open(route)} /></Group>,
  }
  return (
    <Button buttonStyle="plain" action={() => { void pressPlay(app, status, songRequest(media)) }} contextMenu={menu} accessibilityHint={status === "playing" ? t.pause : t.play}>
      <HStack spacing={12} padding={LABEL_PADDING} contentShape="rect">
        <PlayableCover artwork={media.artwork} status={status} size={COVER} />
        <Caption title={media.title} subtitle={subtitle} />
      </HStack>
    </Button>
  )
}

function StaticRow({ media, subtitle, open }: { media: MediaRef; subtitle: string | null; open: OpenRoute }) {
  const route = albumRouteOf(media)
  const content = (
    <HStack spacing={12} padding={LABEL_PADDING} contentShape="rect">
      <Cover artwork={media.artwork} size={COVER} />
      <Caption title={media.title} subtitle={subtitle} />
    </HStack>
  )
  return route === null ? content : <Button buttonStyle="plain" action={() => open(route)}>{content}</Button>
}

function MediaRow({ app, media, subtitle, download, open }: { app: AppController; media: MediaRef; subtitle: string | null; download: MediaDownload | null; open: OpenRoute }) {
  const isPlayable = usePlayable(app)
  return (
    <HStack spacing={4} padding={{ trailing: ROW_PADDING.trailing }}>
      {isPlayable(media)
        ? <PlayRow app={app} media={media} subtitle={subtitle} open={open} />
        : <StaticRow media={media} subtitle={subtitle} open={open} />}
      {isDownloadable(media)
        ? <MediaAction app={app} media={media} download={download} />
        : <Text font="caption" fontWeight="bold" foregroundStyle="secondaryLabel" frame={{ width: 44 }}>MV</Text>}
    </HStack>
  )
}

function LinkRow({ cover, title, subtitle, round, action }: { cover: VirtualNode; title: string; subtitle: string | null; round?: boolean; action: () => void }) {
  return (
    <Button buttonStyle="plain" action={action}>
      <HStack spacing={4} padding={ROW_PADDING} contentShape="rect">
        <HStack spacing={12}>
          <VStack spacing={0} clipShape={round ? "circle" : "rect"}>{cover}</VStack>
          <Caption title={title} subtitle={subtitle} />
        </HStack>
        <Image systemName="chevron.right" font="footnote" fontWeight="semibold" foregroundStyle="tertiaryLabel" frame={{ width: 44, height: 44 }} />
      </HStack>
    </Button>
  )
}

export function BrowseRow({ app, item, downloadFor, open, showType = false }: {
  app: AppController
  item: BrowseItem
  downloadFor: DownloadIndex
  open: OpenRoute
  showType?: boolean
}) {
  const subtitle = subtitleOf(item, showType, useStrings())
  if (item.kind === "media") return <MediaRow app={app} media={item.media} subtitle={subtitle} download={downloadFor(item.media)} open={open} />
  if (item.kind === "artist") {
    return <LinkRow cover={<Cover artwork={item.artist.artwork} size={COVER} />} title={item.artist.name} subtitle={subtitle} round action={() => open({ kind: "artist", artist: item.artist })} />
  }
  const collection = item.collection
  return <LinkRow cover={<CollectionCover app={app} collection={collection} size={COVER} />} title={collection.title} subtitle={subtitle} action={() => open({ kind: "collection", ref: collection })} />
}

export function browseKey(item: BrowseItem, position: number): string {
  if (item.kind === "media") return `${position}:${mediaKey(item.media)}`
  return item.kind === "artist" ? `${position}:artist:${item.artist.id}` : `${position}:${item.collection.type}:${item.collection.id}`
}

export function SkeletonRows({ count, round = false }: { count: number; round?: boolean }) {
  const bar = (width: number, height: number): VirtualNode => <Rectangle fill="tertiarySystemFill" frame={{ width, height }} />
  return (
    <VStack spacing={0} accessibilityHidden>
      {Array.from({ length: count }, (_, position) => (
        <HStack key={String(position)} spacing={12} padding={ROW_PADDING}>
          <Rectangle fill="tertiarySystemFill" frame={{ width: COVER, height: COVER }} clipShape={round ? "circle" : "rect"} />
          <VStack alignment="leading" spacing={8}>
            {bar(130 + (position * 47) % 90, 13)}
            {round ? null : bar(80 + (position * 31) % 50, 11)}
          </VStack>
          <Spacer minLength={8} />
        </HStack>
      ))}
    </VStack>
  )
}

export function Failure({ message, retry }: { message: string; retry: () => void }) {
  const t = useStrings()
  return (
    <VStack spacing={12} padding={{ horizontal: 24, vertical: 32 }} frame={{ maxWidth: "infinity" }}>
      <Text foregroundStyle="secondaryLabel" multilineTextAlignment="center">{message}</Text>
      <Button title={t.common.retry} buttonStyle="bordered" action={retry} />
    </VStack>
  )
}

export function MoreRow({ pages }: { pages: Pages }) {
  if (pages.error !== null) return <Failure message={pages.error} retry={pages.loadMore} />
  if (!pages.more) return null
  return <ProgressView key={`more-${pages.items.length}`} frame={{ maxWidth: "infinity" }} padding={{ vertical: 16 }} onAppear={pages.loadMore} />
}
