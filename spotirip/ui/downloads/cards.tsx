import {
  Button,
  HStack,
  Image,
  Menu,
  ProgressView,
  Rectangle,
  Text,
  VStack,
  ZStack,
  type Color,
} from "scripting"
import type { QueueItem } from "../../services/queue"
import type { PlayableTrack } from "../../services/playback"
import type { AppController } from "../app/controller"
import { Cover } from "../shared/artwork"
import { LocalPlayArea } from "../shared/play-button"
import { localPlayRequest } from "../shared/playback"
import {
  COVER_SIZE,
  SPOTIFY_BORDER,
  SPOTIFY_DANGER,
  SPOTIFY_GREEN,
  SPOTIFY_TEXT,
  SPOTIFY_TEXT_MUTED,
  SPOTIFY_TEXT_SUBTLE,
  cardBackground,
} from "../shared/theme"
import { FormatBadge, ProgressBar, formatSize, linkLabel, stageLabel } from "../shared/ui"
import { downloadErrorText } from "./error-text"
import type { QueueGroupItem } from "./groups"
import type { SavedAlbumGroup, SavedTrack } from "./saved"

const EXPAND_ANIMATION: Animation = Animation.smooth({ duration: 0.24 })

export function queueItemStatusText(item: QueueItem): string {
  if (item.status === "running") {
    if (item.stage === "wait") return item.message !== "" ? "配速等待 " + item.message : "配速等待"
    const label: string = stageLabel(item.stage)
    if (item.total > 0) return label + " · " + formatSize(item.done) + " / " + formatSize(item.total)
    return label
  }
  if (item.status === "done") return item.succeeded > 1 ? "完成 " + String(item.succeeded) + " 首" : "已完成"
  if (item.status === "skipped") return "已存在"
  if (item.status === "failed") return downloadErrorText(item.error)
  if (item.status === "cancelled") return "已取消"
  if (item.status === "pending") return "等待中"
  return ""
}

function queueItemStatusColor(item: QueueItem): Color {
  if (item.status === "failed") return SPOTIFY_DANGER
  if (item.status === "done" || item.status === "running") return SPOTIFY_GREEN
  return SPOTIFY_TEXT_MUTED
}

function queueGroupSummaryText(group: QueueGroupItem): string {
  const total: number = group.items.length
  if (group.running) {
    const waiting: QueueItem | undefined = group.activeItems.find((item: QueueItem): boolean => item.stage === "wait")
    if (waiting !== undefined && group.activeItems.every((item: QueueItem): boolean => item.stage === "wait")) {
      return waiting.message !== "" ? "配速等待 " + waiting.message : "配速等待"
    }
    if (group.activeItems.length > 0) {
      return "下載中 · " + String(group.doneCount) + " / " + String(total) + " 首"
    }
    return "等待中 · " + String(group.doneCount) + " / " + String(total) + " 首"
  }
  if (group.failedCount > 0) {
    return "失敗 " + String(group.failedCount) + " 首 · 完成 " + String(group.doneCount) + " / " + String(total)
  }
  if (group.cancelledCount > 0) {
    return "已取消 · 完成 " + String(group.doneCount) + " / " + String(total)
  }
  return "已完成 " + String(group.doneCount) + " 首"
}

function queueGroupSummaryColor(group: QueueGroupItem): Color {
  if (group.failedCount > 0) return SPOTIFY_DANGER
  if (group.running || group.settled) return SPOTIFY_GREEN
  return SPOTIFY_TEXT_MUTED
}

function ErrorDetailButton({ error }: { error: string }) {
  return (
    <Button
      title="查看錯誤"
      systemImage="exclamationmark.circle"
      action={() => { void Dialog.alert({ title: "下載錯誤", message: error }) }}
    />
  )
}

function QueueTrackStatusGlyph({ item }: { item: QueueItem }) {
  if (item.status === "running") {
    return <ProgressView tint={SPOTIFY_GREEN} frame={{ width: 18, height: 18 }} />
  }
  if (item.status === "done" || item.status === "skipped") {
    return <Image systemName="checkmark.circle.fill" font="subheadline" foregroundStyle={SPOTIFY_GREEN} frame={{ width: 18 }} />
  }
  if (item.status === "failed") {
    return <Image systemName="exclamationmark.circle.fill" font="subheadline" foregroundStyle={SPOTIFY_DANGER} frame={{ width: 18 }} />
  }
  if (item.status === "cancelled") {
    return <Image systemName="xmark.circle" font="subheadline" foregroundStyle={SPOTIFY_TEXT_SUBTLE} frame={{ width: 18 }} />
  }
  return <Image systemName="clock" font="footnote" foregroundStyle={SPOTIFY_TEXT_SUBTLE} frame={{ width: 18 }} />
}

function QueueGroupTrackRow({
  item,
  onCancel,
  onRetry,
}: {
  item: QueueItem
  onCancel: () => void
  onRetry: () => void
}) {
  const title: string = item.title !== "" ? item.title : linkLabel(item.link)
  const status: string = queueItemStatusText(item)
  const tint: Color = queueItemStatusColor(item)
  const active: boolean = item.status === "running" || item.status === "pending"
  const retryable: boolean = item.status === "failed" || item.status === "cancelled"
  const hasProgress: boolean = item.status === "running" && item.total > 0
  const progress: number = hasProgress ? item.done / item.total : 0

  return (
    <VStack alignment="leading" spacing={6} padding={{ horizontal: 12, vertical: 8 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <HStack spacing={10} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <QueueTrackStatusGlyph item={item} />
        <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text
            font="footnote"
            fontWeight="medium"
            foregroundStyle={item.status === "pending" || item.status === "cancelled" ? SPOTIFY_TEXT_MUTED : SPOTIFY_TEXT}
            lineLimit={1}
          >
            {title}
          </Text>
          {status !== "" ? (
            <Text font="caption2" foregroundStyle={tint} lineLimit={2}>
              {status}
            </Text>
          ) : null}
        </VStack>
        {active ? (
          <Button buttonStyle="plain" action={onCancel}>
            <Image
              systemName="xmark.circle.fill"
              font="body"
              foregroundStyle={SPOTIFY_TEXT_SUBTLE}
              padding={4}
              contentShape="rect"
            />
          </Button>
        ) : item.status === "failed" && item.error !== "" ? (
          <Menu label={<HStack padding={4}><Image systemName="ellipsis" foregroundStyle={SPOTIFY_TEXT_MUTED} /></HStack>}>
            <Button title="重試" systemImage="arrow.clockwise" action={onRetry} />
            <ErrorDetailButton error={item.error} />
          </Menu>
        ) : retryable ? (
          <Button buttonStyle="plain" action={onRetry}>
            <Image
              systemName="arrow.clockwise"
              font="footnote"
              foregroundStyle={SPOTIFY_TEXT_MUTED}
              padding={4}
              contentShape="rect"
            />
          </Button>
        ) : null}
      </HStack>
      {hasProgress ? <ProgressBar progress={progress} height={2} /> : null}
    </VStack>
  )
}

export function QueueGroupCard({
  group,
  expanded,
  onToggle,
  onCancelItem,
  onRetryItem,
  onCancelGroup,
  onRetryGroup,
  onRemoveGroup,
}: {
  group: QueueGroupItem
  expanded: boolean
  onToggle: () => void
  onCancelItem: (id: string) => void
  onRetryItem: (id: string) => void
  onCancelGroup: () => void
  onRetryGroup: () => void
  onRemoveGroup: () => void
}) {
  const retryableCount: number = group.failedCount + group.cancelledCount

  return (
    <ZStack padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity" }}>
      <VStack alignment="leading" spacing={0} frame={{ maxWidth: "infinity", alignment: "leading" }} background={cardBackground()}>
        <HStack spacing={8} padding={{ leading: 12, trailing: 8, vertical: 11 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Button buttonStyle="plain" frame={{ maxWidth: "infinity" }} action={onToggle}>
            <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
              <Cover url={group.imageUrl} size={COVER_SIZE.row} radius={6} />
              <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                <Text font="subheadline" fontWeight="bold" foregroundStyle={SPOTIFY_TEXT} lineLimit={1}>
                  {group.title !== "" ? group.title : "專輯"}
                </Text>
                {group.subtitle !== "" ? (
                  <Text font="caption" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
                    {group.subtitle}
                  </Text>
                ) : null}
                <Text font="caption" foregroundStyle={queueGroupSummaryColor(group)} lineLimit={1}>
                  {queueGroupSummaryText(group)}
                </Text>
              </VStack>
              <Image
                systemName="chevron.down"
                font="caption2"
                fontWeight="bold"
                foregroundStyle={SPOTIFY_TEXT_SUBTLE}
                padding={{ trailing: 2 }}
                rotationEffect={expanded ? 180 : 0}
                animation={{ animation: EXPAND_ANIMATION, value: expanded }}
              />
            </HStack>
          </Button>
          <Menu
            label={
              <HStack padding={6}>
                <Image systemName="ellipsis" font="body" foregroundStyle={SPOTIFY_TEXT_MUTED} />
              </HStack>
            }
          >
            {group.running ? <Button title="全部取消" systemImage="xmark" role="destructive" action={onCancelGroup} /> : null}
            {retryableCount > 0 ? <Button title="重試失敗" systemImage="arrow.clockwise" action={onRetryGroup} /> : null}
            <Button title="移除" systemImage="trash" role="destructive" action={onRemoveGroup} />
          </Menu>
        </HStack>

        {group.running ? (
          <VStack padding={{ horizontal: 12, bottom: expanded ? 8 : 11 }} frame={{ maxWidth: "infinity" }}>
            <ProgressBar progress={group.progress} height={3} />
          </VStack>
        ) : null}

        {expanded ? (
          <VStack alignment="leading" spacing={0} padding={{ bottom: 4 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <Rectangle fill={SPOTIFY_BORDER} frame={{ maxWidth: "infinity", minHeight: 0.5, maxHeight: 0.5 }} />
            {group.items.map((item: QueueItem) => (
              <QueueGroupTrackRow
                key={item.id}
                item={item}
                onCancel={() => onCancelItem(item.id)}
                onRetry={() => onRetryItem(item.id)}
              />
            ))}
          </VStack>
        ) : null}
      </VStack>
    </ZStack>
  )
}

export function QueueSingleCard({
  item,
  cancel,
  retry,
  remove,
}: {
  item: QueueItem
  cancel: () => void
  retry: () => void
  remove: () => void
}) {
  const title: string = item.title !== "" ? item.title : linkLabel(item.link)
  const status: string = queueItemStatusText(item)
  const tint: Color = queueItemStatusColor(item)
  const active: boolean = item.status === "pending" || item.status === "running"
  const retryable: boolean = item.status === "failed" || item.status === "cancelled"
  const progress: number = item.status === "running" && item.total > 0 ? item.done / item.total : 0

  return (
    <ZStack padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity" }}>
      <VStack alignment="leading" spacing={10} padding={{ horizontal: 12, vertical: 11 }} frame={{ maxWidth: "infinity", alignment: "leading" }} background={cardBackground()}>
        <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Cover url={item.imageUrl} size={COVER_SIZE.row} radius={6} />
          <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <Text font="subheadline" fontWeight="semibold" foregroundStyle={SPOTIFY_TEXT} lineLimit={1}>
              {title}
            </Text>
            {item.subtitle !== "" ? (
              <Text font="caption" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
                {item.subtitle}
              </Text>
            ) : null}
            {status !== "" ? (
              <Text font="caption" foregroundStyle={tint} lineLimit={2}>
                {status}
              </Text>
            ) : null}
          </VStack>
          {active ? (
            <Button buttonStyle="plain" action={cancel}>
              <Image
                systemName="xmark.circle.fill"
                font="title3"
                foregroundStyle={SPOTIFY_TEXT_MUTED}
                padding={4}
                contentShape="rect"
              />
            </Button>
          ) : retryable ? (
            <Menu label={<HStack padding={4}><Image systemName="ellipsis" foregroundStyle={SPOTIFY_TEXT_MUTED} /></HStack>}>
              <Button title="重試" systemImage="arrow.clockwise" action={retry} />
              {item.status === "failed" && item.error !== "" ? <ErrorDetailButton error={item.error} /> : null}
              <Button title="移除" systemImage="trash" role="destructive" action={remove} />
            </Menu>
          ) : (
            <Button buttonStyle="plain" action={remove}>
              <Image
                systemName="xmark"
                font="footnote"
                foregroundStyle={SPOTIFY_TEXT_SUBTLE}
                padding={6}
                contentShape="rect"
              />
            </Button>
          )}
        </HStack>
        {item.status === "running" && item.total > 0 ? <ProgressBar progress={progress} height={3} /> : null}
      </VStack>
    </ZStack>
  )
}

function savedTrackDetail(track: SavedTrack, groupArtist: string): string {
  const parts: string[] = []
  if (track.artist !== "" && track.artist !== groupArtist) parts.push(track.artist)
  parts.push(track.ext)
  parts.push(formatSize(track.size))
  return parts.join(" · ")
}

export function SavedAlbumCard({
  app,
  group,
  expanded,
  onToggle,
  onSharePaths,
  onRequestDelete,
}: {
  app: AppController
  group: SavedAlbumGroup
  expanded: boolean
  onToggle: () => void
  onSharePaths: (paths: string[]) => void
  onRequestDelete: (title: string, paths: string[]) => void
}) {
  const summaryParts: string[] = []
  if (group.artist !== "") summaryParts.push(group.artist)
  summaryParts.push(String(group.tracks.length) + " 首")
  summaryParts.push(formatSize(group.size))
  const allPaths: string[] = group.tracks.map((track: SavedTrack): string => track.path)

  return (
    <ZStack padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity" }}>
      <VStack alignment="leading" spacing={0} frame={{ maxWidth: "infinity", alignment: "leading" }} background={cardBackground()}>
        <HStack spacing={8} padding={{ leading: 12, trailing: 8, vertical: 10 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Button buttonStyle="plain" frame={{ maxWidth: "infinity" }} action={onToggle}>
            <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
              <Cover url={group.coverPath} size={COVER_SIZE.row} radius={6} />
              <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                <Text font="body" fontWeight="semibold" foregroundStyle={SPOTIFY_TEXT} lineLimit={1}>
                  {group.title}
                </Text>
                <Text font="caption" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
                  {summaryParts.join(" · ")}
                </Text>
              </VStack>
              <Image
                systemName="chevron.down"
                font="caption2"
                fontWeight="bold"
                foregroundStyle={SPOTIFY_TEXT_SUBTLE}
                padding={{ trailing: 2 }}
                rotationEffect={expanded ? 180 : 0}
                animation={{ animation: EXPAND_ANIMATION, value: expanded }}
              />
            </HStack>
          </Button>
          <Menu
            label={
              <HStack padding={6}>
                <Image systemName="ellipsis" font="body" foregroundStyle={SPOTIFY_TEXT_MUTED} />
              </HStack>
            }
          >
            <Button title="分享專輯" systemImage="square.and.arrow.up" action={() => onSharePaths(allPaths)} />
            <Button title="刪除專輯" systemImage="trash" role="destructive" action={() => onRequestDelete(group.title, allPaths)} />
          </Menu>
        </HStack>

        {expanded ? (
          <VStack alignment="leading" spacing={0} padding={{ bottom: 4 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <Rectangle fill={SPOTIFY_BORDER} frame={{ maxWidth: "infinity", minHeight: 0.5, maxHeight: 0.5 }} />
            {group.tracks.map((track: SavedTrack, index: number) => {
              const playable: PlayableTrack = {
                link: track.path,
                title: track.title,
                artist: track.artist,
                imageUrl: group.coverPath,
                filePath: track.path,
              }
              const queue: PlayableTrack[] = group.tracks.map((entry: SavedTrack): PlayableTrack => ({
                link: entry.path,
                title: entry.title,
                artist: entry.artist,
                imageUrl: group.coverPath,
                filePath: entry.path,
              }))
              return (
              <HStack
                key={track.path}
                spacing={10}
                padding={{ leading: 12, trailing: 8, vertical: 8 }}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
              >
                <LocalPlayArea app={app} link={track.path} request={localPlayRequest(queue, playable)} title={track.title}>
                  <Text
                    font="caption"
                    monospacedDigit
                    foregroundStyle={SPOTIFY_TEXT_SUBTLE}
                    frame={{ width: 22, alignment: "center" }}
                  >
                    {String(track.trackNumber > 0 ? track.trackNumber : index + 1)}
                  </Text>
                  <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                    <Text font="subheadline" fontWeight="medium" foregroundStyle={SPOTIFY_TEXT} lineLimit={1}>
                      {track.title}
                    </Text>
                    <Text font="caption2" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
                      {savedTrackDetail(track, group.artist)}
                    </Text>
                  </VStack>
                </LocalPlayArea>
                <Menu
                  label={
                    <HStack padding={6}>
                      <Image systemName="ellipsis" font="footnote" foregroundStyle={SPOTIFY_TEXT_MUTED} />
                    </HStack>
                  }
                >
                  <Button title="分享" systemImage="square.and.arrow.up" action={() => onSharePaths([track.path])} />
                  <Button title="刪除" systemImage="trash" role="destructive" action={() => onRequestDelete(track.title, [track.path])} />
                </Menu>
              </HStack>
              )
            })}
          </VStack>
        ) : null}
      </VStack>
    </ZStack>
  )
}

export function SavedSingleCard({
  app,
  group,
  onSharePaths,
  onRequestDelete,
}: {
  app: AppController
  group: SavedAlbumGroup
  onSharePaths: (paths: string[]) => void
  onRequestDelete: (title: string, paths: string[]) => void
}) {
  const track: SavedTrack = group.tracks[0]
  const playable: PlayableTrack = {
    link: track.path,
    title: track.title,
    artist: track.artist,
    imageUrl: group.coverPath,
    filePath: track.path,
  }
  const parts: string[] = []
  if (track.artist !== "") parts.push(track.artist)
  parts.push(track.ext)
  parts.push(formatSize(track.size))

  return (
    <VStack padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity" }}>
      <HStack
        spacing={12}
        padding={{ leading: 12, trailing: 8, vertical: 10 }}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        background={cardBackground()}
      >
        <LocalPlayArea app={app} link={track.path} request={localPlayRequest([playable], playable)} title={track.title} spacing={12}>
          {group.coverPath !== "" ? <Cover url={group.coverPath} size={COVER_SIZE.row} radius={6} /> : <FormatBadge ext={track.ext} />}
          <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <Text font="body" fontWeight="semibold" foregroundStyle={SPOTIFY_TEXT} lineLimit={1}>
              {track.title}
            </Text>
            <Text font="caption" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
              {parts.join(" · ")}
            </Text>
          </VStack>
        </LocalPlayArea>
        <Menu
          label={
            <HStack padding={6}>
              <Image systemName="ellipsis" font="body" foregroundStyle={SPOTIFY_TEXT_MUTED} />
            </HStack>
          }
        >
          <Button title="分享" systemImage="square.and.arrow.up" action={() => onSharePaths([track.path])} />
          <Button title="刪除" systemImage="trash" role="destructive" action={() => onRequestDelete(track.title, [track.path])} />
        </Menu>
      </HStack>
    </VStack>
  )
}
