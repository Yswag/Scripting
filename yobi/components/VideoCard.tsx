import { Button, HStack, Image, Menu, Text, VStack } from "scripting"
import type { ScrollVisibilityChangeOptions, VirtualNode } from "scripting"
import type { OpenChannel, UnifiedVideoItem } from "../types/index"
import { addToPlaylistFlow, copyVideoLink, toggleWatchLaterAction } from "../actions/index"
import { formatCount } from "../utils/format"
import { Avatar, ProviderMark, Skeleton, Thumbnail } from "../ui/primitives"
import { pageContentWidth, radius, space, thumbHeight, type } from "../ui/theme"

export { addToPlaylistFlow } from "../actions/index"

export interface CardAction {
  label: string
  icon: string
  destructive?: boolean
  onTap: () => void
}

export interface VideoCardProps {
  item: UnifiedVideoItem
  layout?: "grid" | "row"
  showProvider: boolean
  progressSeconds?: number
  meta?: string
  actions?: CardAction[]
  scrollVisibility?: ScrollVisibilityChangeOptions
  onSelect: (item: UnifiedVideoItem) => void
  onOpenChannel?: OpenChannel
}

const ROW_THUMB_WIDTH: number = 164

function watchedRatio(item: UnifiedVideoItem, progressSeconds?: number): number {
  if (!progressSeconds || progressSeconds <= 0 || item.duration <= 0) return 0
  return Math.min(1, progressSeconds / item.duration)
}

function cardMenu(item: UnifiedVideoItem, actions?: CardAction[]): VirtualNode {
  return (
    <Menu
      label={
        <HStack spacing={0} frame={{ width: 28, height: 28 }} contentShape="rect">
          <Image systemName="ellipsis" font={15} fontWeight="semibold" foregroundStyle="secondaryLabel" />
        </HStack>
      }
    >
      <Button
        title="加入稍後觀看"
        systemImage="bookmark"
        action={() => {
          toggleWatchLaterAction(item)
        }}
      />
      <Button
        title="加入播放清單"
        systemImage="text.badge.plus"
        action={() => {
          void addToPlaylistFlow(item)
        }}
      />
      <Button
        title="複製連結"
        systemImage="link"
        action={() => {
          void copyVideoLink(item)
        }}
      />
      {(actions ?? []).map((action: CardAction) => (
        <Button
          key={`act-${action.label}`}
          title={action.label}
          systemImage={action.icon}
          role={action.destructive ? "destructive" : undefined}
          action={action.onTap}
        />
      ))}
    </Menu>
  )
}

function metaText(item: UnifiedVideoItem): string {
  const parts: string[] = []
  if (item.isLive) {
    if ((item.viewCount ?? 0) > 0) parts.push(`${formatCount(item.viewCount)} 人正在觀看`)
  } else if (item.viewCount !== undefined) {
    parts.push(`${formatCount(item.viewCount)} 次觀看`)
  }
  if (item.publishedText) parts.push(item.publishedText)
  return parts.join(" · ")
}

function selectCard(props: VideoCardProps): void {
  props.onSelect(props.item)
}

function joinCardMeta(author: string, meta: string): string {
  return meta ? `${author} · ${meta}` : author
}

function RowCard(props: VideoCardProps): VirtualNode {
  const item: UnifiedVideoItem = props.item

  return (
    <HStack
      alignment="top"
      spacing={12}
      padding={{ horizontal: space.page, vertical: 8 }}
      frame={{ maxWidth: "infinity" }}
      contentShape="rect"
      onScrollVisibilityChange={props.scrollVisibility}
      onTapGesture={() => selectCard(props)}
    >
      <Thumbnail
        url={item.thumbnailUrl}
        width={ROW_THUMB_WIDTH}
        cornerRadius={radius.sm}
        duration={item.duration}
        isLive={item.isLive}
        membersOnly={item.membersOnly}
        progress={watchedRatio(item, props.progressSeconds)}
      />

      <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text
          font={type.body}
          fontWeight="semibold"
          foregroundStyle="label"
          lineLimit={2}
          multilineTextAlignment="leading"
        >
          {item.title}
        </Text>
        <HStack spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {props.showProvider ? <ProviderMark provider={item.provider} size={type.meta - 1} /> : null}
          <Text font={type.meta} foregroundStyle="secondaryLabel" lineLimit={1}>{item.authorName}</Text>
        </HStack>
        <HStack spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font={type.caption} foregroundStyle="tertiaryLabel" lineLimit={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            {props.meta ?? metaText(item)}
          </Text>
          {cardMenu(item, props.actions)}
        </HStack>
      </VStack>
    </HStack>
  )
}

function GridCard(props: VideoCardProps): VirtualNode {
  const item: UnifiedVideoItem = props.item
  const select = (): void => selectCard(props)
  const openChannel = (): void => {
    props.onOpenChannel?.(item.provider, item.authorId, item.authorName, item.authorAvatar)
  }

  return (
    <VStack
      spacing={12}
      padding={{ horizontal: space.page }}
      frame={{ maxWidth: "infinity" }}
      onScrollVisibilityChange={props.scrollVisibility}
    >
      <Thumbnail
        url={item.thumbnailUrl}
        cornerRadius={radius.lg}
        duration={item.duration}
        isLive={item.isLive}
        membersOnly={item.membersOnly}
        progress={watchedRatio(item, props.progressSeconds)}
        onTap={select}
      />

      <HStack alignment="top" spacing={12} frame={{ maxWidth: "infinity" }}>
        <Avatar
          url={item.authorAvatar}
          name={item.authorName}
          size={38}
          provider={item.provider}
          onTap={openChannel}
        />
        <VStack
          alignment="leading"
          spacing={4}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
          contentShape="rect"
          onTapGesture={select}
        >
          <Text
            font={type.cardTitle + 1}
            fontWeight="semibold"
            foregroundStyle="label"
            lineLimit={2}
            multilineTextAlignment="leading"
          >
            {item.title}
          </Text>
          <HStack spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            {props.showProvider ? <ProviderMark provider={item.provider} size={type.meta} /> : null}
            <Text font={type.meta + 1} foregroundStyle="secondaryLabel" lineLimit={1}>
              {joinCardMeta(item.authorName, props.meta ?? metaText(item))}
            </Text>
          </HStack>
        </VStack>
        {cardMenu(item, props.actions)}
      </HStack>
    </VStack>
  )
}

export function VideoCard(props: VideoCardProps): VirtualNode {
  if (props.layout === "row") return <RowCard {...props} />
  return <GridCard {...props} />
}

export function VideoCardSkeleton(props: { layout: "grid" | "row"; count?: number }): VirtualNode {
  if (props.layout === "row") {
    return (
      <VStack spacing={16} padding={{ horizontal: space.page, vertical: 8 }}>
        {Array.from({ length: props.count ?? 6 }, (_, index: number) => (
          <HStack key={`sk-row-${index}`} spacing={12} alignment="top">
            <Skeleton width={ROW_THUMB_WIDTH} height={thumbHeight(ROW_THUMB_WIDTH)} cornerRadius={radius.sm} />
            <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Skeleton height={13} />
              <Skeleton width={110} height={13} />
              <Skeleton width={70} height={10} />
            </VStack>
          </HStack>
        ))}
      </VStack>
    )
  }
  return (
    <VStack spacing={space.cardGap} padding={{ horizontal: space.page }}>
      {Array.from({ length: props.count ?? 2 }, (_, index: number) => (
        <VStack key={`sk-grid-${index}`} spacing={12}>
          <Skeleton height={thumbHeight(pageContentWidth())} cornerRadius={radius.lg} />
          <HStack spacing={12} alignment="top">
            <Skeleton width={38} height={38} cornerRadius={19} />
            <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Skeleton height={14} />
              <Skeleton width={160} height={11} />
            </VStack>
          </HStack>
        </VStack>
      ))}
    </VStack>
  )
}
