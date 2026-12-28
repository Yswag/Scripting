import {
  Button,
  HStack,
  Image,
  ProgressView,
  Rectangle,
  RoundedRectangle,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  type Color,
  type VirtualNode,
} from "scripting"
import { splitSpotifyLink } from "../../services/spotify"
import type { SearchItem } from "../../services/spotify"
import type { QueueStatus } from "../../services/queue"
import { Cover, LikedSongsCover } from "./artwork"
import {
  COVER_SIZE,
  SPOTIFY_DANGER,
  SPOTIFY_GREEN,
  SPOTIFY_SURFACE_ALT,
  SPOTIFY_SURFACE_HIGH,
  SPOTIFY_TEXT,
  SPOTIFY_TEXT_MUTED,
  SPOTIFY_TEXT_SUBTLE,
  cardBackground,
} from "./theme"

export function formatDuration(ms: number): string {
  const total: number = Math.max(0, Math.round(ms / 1000))
  const minutes: number = Math.floor(total / 60)
  const seconds: number = total % 60
  return minutes + ":" + String(seconds).padStart(2, "0")
}

export function formatTotalDuration(ms: number): string {
  const totalMinutes: number = Math.max(1, Math.round(ms / 60000))
  const hours: number = Math.floor(totalMinutes / 60)
  const minutes: number = totalMinutes % 60
  if (hours > 0) return hours + " 小時 " + minutes + " 分"
  return minutes + " 分鐘"
}

export function formatDate(timestamp: number): string {
  if (timestamp <= 0) return ""
  const date: Date = new Date(timestamp)
  const day: string = String(date.getMonth() + 1) + "月" + String(date.getDate()) + "日"
  return date.getFullYear() === new Date().getFullYear() ? day : String(date.getFullYear()) + "年" + day
}

export function formatSize(bytes: number): string {
  if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + " GB"
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB"
  if (bytes >= 1024) return Math.round(bytes / 1024) + " KB"
  return String(bytes) + " B"
}

export function formatCompactCount(count: number): string {
  if (count >= 100000000) return (count / 100000000).toFixed(1) + " 億"
  if (count >= 10000) return (count / 10000).toFixed(1) + " 萬"
  return count.toLocaleString("en-US")
}

const KIND_LABELS: Record<string, string> = {
  track: "歌曲",
  episode: "單集",
  album: "專輯",
  artist: "藝人",
  playlist: "播放清單",
  podcast: "節目",
  show: "節目",
  liked: "播放清單",
}

export function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind
}

function shortId(value: string): string {
  return value.length > 10 ? value.slice(0, 10) + "…" : value
}

export function linkLabel(link: string): string {
  const parsed = splitSpotifyLink(link)
  if (parsed.kind === "" || parsed.id === "") return link
  return kindLabel(parsed.kind) + " " + shortId(parsed.id)
}

const STAGE_LABELS: Record<string, string> = {
  start: "準備中",
  wait: "配速等待",
  metadata: "取得資訊",
  license: "驗證授權",
  derive: "解析金鑰",
  download: "下載中",
  decrypt: "解密中",
  tags: "寫入標籤",
}

export function stageLabel(stage: string): string {
  return STAGE_LABELS[stage] ?? stage
}

export function fileFormatLabel(name: string): string {
  const dot: number = name.lastIndexOf(".")
  if (dot < 0) return "AUDIO"
  const ext: string = name.slice(dot + 1).toUpperCase()
  return ext === "" ? "AUDIO" : ext
}

export function fileFormatColor(ext: string): Color {
  if (ext === "FLAC") return SPOTIFY_GREEN
  if (ext === "OGG") return "#3DA5F5"
  if (ext === "M4A" || ext === "AAC") return "#F5A623"
  return SPOTIFY_TEXT_MUTED
}

export interface ChipOption<T extends string> {
  id: T
  label: string
}

export function ChipBar<T extends string>({
  items,
  selected,
  onSelect,
}: {
  items: Array<ChipOption<T>>
  selected: T
  onSelect: (id: T) => void
}) {
  return (
    <ScrollView axes="horizontal" scrollIndicator="hidden">
      <HStack spacing={8} padding={{ horizontal: 16, vertical: 2 }}>
        {items.map((chip: ChipOption<T>) => {
          const active: boolean = chip.id === selected
          return (
            <Button key={chip.id} buttonStyle="plain" action={() => onSelect(chip.id)}>
              <Text
                font="subheadline"
                fontWeight={active ? "semibold" : "medium"}
                foregroundStyle={active ? "#000000" : SPOTIFY_TEXT}
                fixedSize={{ horizontal: true, vertical: false }}
                padding={{ horizontal: 14, vertical: 7 }}
                background={{ style: active ? SPOTIFY_GREEN : SPOTIFY_SURFACE_HIGH, shape: "capsule" }}
                contentShape="capsule"
              >
                {chip.label}
              </Text>
            </Button>
          )
        })}
      </HStack>
    </ScrollView>
  )
}

export function PrimaryPillButton({
  title,
  systemImage,
  disabled = false,
  action,
}: {
  title: string
  systemImage?: string
  disabled?: boolean
  action: () => void
}) {
  return (
    <Button buttonStyle="plain" disabled={disabled} action={action}>
      <HStack
        spacing={8}
        padding={{ horizontal: 20 }}
        frame={{ height: 42 }}
        fixedSize={{ horizontal: true, vertical: false }}
        background={{ style: SPOTIFY_GREEN, shape: "capsule" }}
        opacity={disabled ? 0.55 : 1}
        contentShape="capsule"
      >
        {systemImage !== undefined ? (
          <Image systemName={systemImage} font="subheadline" fontWeight="bold" foregroundStyle="#000000" />
        ) : null}
        <Text
          font="subheadline"
          fontWeight="bold"
          foregroundStyle="#000000"
          fixedSize={{ horizontal: true, vertical: false }}
        >
          {title}
        </Text>
      </HStack>
    </Button>
  )
}

export function SecondaryPillButton({
  title,
  systemImage,
  disabled = false,
  action,
}: {
  title: string
  systemImage?: string
  disabled?: boolean
  action: () => void
}) {
  return (
    <Button buttonStyle="plain" disabled={disabled} action={action}>
      <HStack
        spacing={6}
        padding={{ horizontal: 16 }}
        frame={{ height: 38 }}
        fixedSize={{ horizontal: true, vertical: false }}
        background={{ style: SPOTIFY_SURFACE_HIGH, shape: "capsule" }}
        opacity={disabled ? 0.55 : 1}
        contentShape="capsule"
      >
        {systemImage !== undefined ? (
          <Image systemName={systemImage} font="footnote" fontWeight="semibold" foregroundStyle={SPOTIFY_TEXT} />
        ) : null}
        <Text
          font="footnote"
          fontWeight="semibold"
          foregroundStyle={SPOTIFY_TEXT}
          fixedSize={{ horizontal: true, vertical: false }}
        >
          {title}
        </Text>
      </HStack>
    </Button>
  )
}

export function SectionHeader({ title, trailing }: { title: string; trailing?: VirtualNode }) {
  return (
    <HStack padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <Text font="title3" fontWeight="bold" foregroundStyle={SPOTIFY_TEXT}>
        {title}
      </Text>
      <Spacer />
      {trailing ?? null}
    </HStack>
  )
}

export function DownloadStatusIcon({ status }: { status: QueueStatus | null }) {
  if (status === "running") {
    return <ProgressView tint={SPOTIFY_GREEN} frame={{ width: 20, height: 20 }} />
  }
  if (status === "pending") {
    return <Image systemName="clock" font="body" foregroundStyle={SPOTIFY_TEXT_MUTED} />
  }
  if (status === "done" || status === "skipped") {
    return <Image systemName="checkmark.circle.fill" font="body" foregroundStyle={SPOTIFY_GREEN} />
  }
  if (status === "failed") {
    return <Image systemName="exclamationmark.circle.fill" font="body" foregroundStyle={SPOTIFY_DANGER} />
  }
  return <Image systemName="arrow.down.circle" font="body" foregroundStyle={SPOTIFY_TEXT_MUTED} />
}

export function isDownloadable(status: QueueStatus | null): boolean {
  return status === null || status === "failed" || status === "cancelled"
}

export function DownloadButton({
  title,
  status,
  onDownload,
}: {
  title: string
  status: QueueStatus | null
  onDownload: () => void
}) {
  const icon = (
    <ZStack frame={{ width: 44, height: 44 }} contentShape="rect">
      <DownloadStatusIcon status={status} />
    </ZStack>
  )
  if (!isDownloadable(status)) return icon
  return (
    <Button buttonStyle="plain" accessibilityLabel={"下載 " + title} action={onDownload}>
      {icon}
    </Button>
  )
}

export function ChevronIcon() {
  return <Image systemName="chevron.right" font="caption" fontWeight="semibold" foregroundStyle={SPOTIFY_TEXT_SUBTLE} />
}

export interface RowSelection {
  selected: boolean
  onToggle: () => void
}

function RowControl({ status, selection }: { status: QueueStatus | null; selection: RowSelection | undefined }) {
  const selecting: boolean = selection !== undefined
  const selected: boolean = selection?.selected === true
  return (
    <ZStack frame={{ width: 44, height: 44 }}>
      <ZStack opacity={selecting ? 0 : 1} scaleEffect={selecting ? 0.4 : 1}>
        <DownloadStatusIcon status={status} />
      </ZStack>
      <Image
        systemName={selected ? "checkmark.circle.fill" : "circle"}
        font="title3"
        foregroundStyle={selected ? SPOTIFY_TEXT : SPOTIFY_TEXT_SUBTLE}
        contentTransition="symbolEffectReplace"
        opacity={selecting ? 1 : 0}
        scaleEffect={selecting ? 1 : 0.4}
      />
    </ZStack>
  )
}

export function TrackRow({
  item,
  trackNumber,
  showCover = true,
  titleLines = 1,
  status = null,
  selection,
  onDownload,
}: {
  item: SearchItem
  trackNumber?: number
  showCover?: boolean
  titleLines?: number
  status?: QueueStatus | null
  selection?: RowSelection
  onDownload: () => void
}) {
  const downloaded: boolean = status === "done" || status === "skipped"
  const row = (
    <HStack
      spacing={0}
      padding={{ leading: 16, trailing: 4, vertical: 6 }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      contentShape="rect"
    >
      <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        {trackNumber !== undefined ? (
          <Text
            font="subheadline"
            monospacedDigit
            foregroundStyle={downloaded ? SPOTIFY_GREEN : SPOTIFY_TEXT_MUTED}
            frame={{ width: 24, alignment: "center" }}
          >
            {String(trackNumber)}
          </Text>
        ) : showCover ? (
          <Cover url={item.imageUrl} size={COVER_SIZE.row} radius={6} />
        ) : null}
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text
            font="body"
            fontWeight="medium"
            foregroundStyle={downloaded ? SPOTIFY_GREEN : SPOTIFY_TEXT}
            lineLimit={titleLines}
          >
            {item.name}
          </Text>
          {item.subtitle !== "" ? (
            <Text font="footnote" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
              {item.subtitle}
            </Text>
          ) : null}
        </VStack>
        {item.durationMs > 0 ? (
          <Text font="caption" monospacedDigit foregroundStyle={SPOTIFY_TEXT_SUBTLE}>
            {formatDuration(item.durationMs)}
          </Text>
        ) : null}
      </HStack>
      <RowControl status={status} selection={selection} />
    </HStack>
  )
  return (
    <ZStack alignment="trailing" frame={{ maxWidth: "infinity" }}>
      <Button
        buttonStyle="plain"
        frame={{ maxWidth: "infinity" }}
        allowsHitTesting={selection !== undefined}
        accessibilityHidden={selection !== undefined}
        overlay={
          <Rectangle
            fill="rgba(0,0,0,0.001)"
            allowsHitTesting={false}
            accessibilityHidden={selection === undefined}
            accessibilityLabel={item.name}
            accessibilityAddTraits={selection?.selected === true ? ["isButton", "isSelected"] : ["isButton"]}
          />
        }
        action={() => selection?.onToggle()}
      >
        {row}
      </Button>
      {selection === undefined && isDownloadable(status) ? (
        <Button buttonStyle="plain" accessibilityLabel={"下載 " + item.name} action={onDownload}>
          <Rectangle fill="rgba(0,0,0,0.001)" frame={{ width: 48, height: 44 }} contentShape="rect" />
        </Button>
      ) : null}
    </ZStack>
  )
}

export function MediaListRow({
  title,
  subtitle = "",
  imageUrl,
  circle = false,
  icon = "music.note",
  trailing,
  action,
}: {
  title: string
  subtitle?: string
  imageUrl: string
  circle?: boolean
  icon?: string
  trailing?: VirtualNode
  action: () => void
}) {
  const size: number = COVER_SIZE.row
  return (
    <Button buttonStyle="plain" frame={{ maxWidth: "infinity" }} action={action}>
      <HStack
        spacing={12}
        padding={{ horizontal: 16, vertical: 7 }}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        contentShape="rect"
      >
        <Cover url={imageUrl} size={size} radius={circle ? size / 2 : 6} circle={circle} icon={icon} />
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="body" fontWeight="medium" foregroundStyle={SPOTIFY_TEXT} lineLimit={1}>
            {title}
          </Text>
          {subtitle !== "" ? (
            <Text font="footnote" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
              {subtitle}
            </Text>
          ) : null}
        </VStack>
        {trailing ?? <ChevronIcon />}
      </HStack>
    </Button>
  )
}

export function MediaCard({
  title,
  subtitle = "",
  imageUrl,
  circle = false,
  icon = "music.note",
  action,
}: {
  title: string
  subtitle?: string
  imageUrl: string
  circle?: boolean
  icon?: string
  action: () => void
}) {
  const size: number = circle ? COVER_SIZE.artistCard : COVER_SIZE.card
  return (
    <Button buttonStyle="plain" action={action}>
      <VStack
        alignment={circle ? "center" : "leading"}
        spacing={8}
        frame={{ width: size, alignment: circle ? "center" : "leading" }}
        contentShape="rect"
      >
        <Cover url={imageUrl} size={size} radius={circle ? size / 2 : 8} circle={circle} icon={icon} />
        <VStack alignment={circle ? "center" : "leading"} spacing={2} frame={{ width: size, alignment: circle ? "center" : "leading" }}>
          <Text
            font="subheadline"
            fontWeight="semibold"
            foregroundStyle={SPOTIFY_TEXT}
            multilineTextAlignment={circle ? "center" : "leading"}
            lineLimit={1}
          >
            {title}
          </Text>
          {subtitle !== "" ? (
            <Text
              font="caption"
              foregroundStyle={SPOTIFY_TEXT_MUTED}
              multilineTextAlignment={circle ? "center" : "leading"}
              lineLimit={1}
            >
              {subtitle}
            </Text>
          ) : null}
        </VStack>
      </VStack>
    </Button>
  )
}

export function QuickTile({
  title,
  imageUrl,
  liked = false,
  width,
  action,
}: {
  title: string
  imageUrl: string
  liked?: boolean
  width: number
  action: () => void
}) {
  const shape = { type: "rect" as const, cornerRadius: 6, style: "continuous" as const }
  return (
    <Button buttonStyle="plain" frame={{ width }} action={action}>
      <ZStack frame={{ width, height: 56, alignment: "leading" }} clipShape={shape} contentShape="rect">
        <RoundedRectangle cornerRadius={6} fill={SPOTIFY_SURFACE_ALT} frame={{ width, height: 56 }} />
        <HStack spacing={10} frame={{ width, height: 56, alignment: "leading" }}>
          {liked ? <LikedSongsCover size={56} radius={0} /> : <Cover url={imageUrl} size={56} radius={0} />}
          <Text
            font="footnote"
            fontWeight="semibold"
            foregroundStyle={SPOTIFY_TEXT}
            lineLimit={2}
            padding={{ trailing: 8 }}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {title}
          </Text>
        </HStack>
      </ZStack>
    </Button>
  )
}

export function FormatBadge({ ext }: { ext: string }) {
  const color: Color = fileFormatColor(ext)
  const size: number = COVER_SIZE.row
  const shape = { type: "rect" as const, cornerRadius: 6, style: "continuous" as const }
  return (
    <ZStack frame={{ width: size, height: size }} clipShape={shape}>
      <RoundedRectangle cornerRadius={6} fill={SPOTIFY_SURFACE_HIGH} frame={{ width: size, height: size }} />
      <Text font="caption2" fontWeight="bold" foregroundStyle={color} monospaced>
        {ext}
      </Text>
    </ZStack>
  )
}

export function ProgressBar({ progress, height = 3 }: { progress: number; height?: number }) {
  const clamped: number = Math.max(0.02, Math.min(1, progress))
  return (
    <VStack spacing={0} frame={{ maxWidth: "infinity", minHeight: height, maxHeight: height }} clipShape="capsule">
      <ZStack frame={{ maxWidth: "infinity", minHeight: height, maxHeight: height, alignment: "leading" }}>
        <Rectangle fill={SPOTIFY_SURFACE_HIGH} frame={{ maxWidth: "infinity", minHeight: height, maxHeight: height }} />
        <Rectangle
          fill={SPOTIFY_GREEN}
          frame={{ maxWidth: "infinity", minHeight: height, maxHeight: height }}
          scaleEffect={{ x: clamped, y: 1, anchor: "leading" }}
        />
      </ZStack>
    </VStack>
  )
}

export function EmptyCard({ icon, title, action }: { icon: string; title: string; action?: VirtualNode }) {
  return (
    <ZStack frame={{ maxWidth: "infinity" }} padding={{ horizontal: 16, vertical: 12 }}>
      <VStack alignment="center" spacing={12} padding={{ horizontal: 20, vertical: 28 }} frame={{ maxWidth: "infinity" }} background={cardBackground()}>
        <Image systemName={icon} font="title" foregroundStyle={SPOTIFY_TEXT_SUBTLE} />
        <Text font="subheadline" fontWeight="semibold" foregroundStyle={SPOTIFY_TEXT_MUTED}>
          {title}
        </Text>
        {action ?? null}
      </VStack>
    </ZStack>
  )
}
