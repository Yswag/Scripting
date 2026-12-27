import { HStack, Image, Spacer, Text, VStack, type Color, type VirtualNode } from "scripting"
import type { QueueItem } from "../../services/queue"
import type { AppController } from "../app/controller"
import { useStrings } from "../i18n"
import { Cover } from "../shared/cover"
import { Filled } from "../shared/filled"
import { EDGE, inverted, paintOf, SCREEN_WIDTH, type Paint } from "../shared/paint"
import { stageOf, useGroupFraction, useLiveItem } from "../shared/queue"
import type { AlbumGroup } from "./groups"
import { Alert, confirmRetry, isRetryable, isRunning, Mark, Note, noteOf, rowActions } from "./status"

const TALL = 132
const SHORT = 76
const TRACK = 52
const PAD = 14

export const EXPAND: Animation = Animation.smooth({ duration: 0.3 })

export function AlbumHeader({ app, group, expanded, toggle, cancel, retry }: {
  app: AppController
  group: AlbumGroup
  expanded: boolean
  toggle: () => void
  cancel: () => void
  retry: () => void
}) {
  const t = useStrings()
  const fraction = useGroupFraction(app, group.items)
  const running = group.items.some(isRunning)
  const done = group.items.filter(item => stageOf(item) === "done").length
  const failed = group.items.some(item => stageOf(item) === "failed")
  const height = running ? TALL : SHORT

  const render = (ink: Color): VirtualNode => (
    <HStack spacing={10} padding={{ horizontal: PAD }}>
      <VStack alignment="leading" spacing={2}>
        <Text font={running ? "title2" : "headline"} fontWeight={running ? "black" : "bold"} lineLimit={running ? 2 : 1} minScaleFactor={0.8} foregroundStyle={ink}>{group.title}</Text>
        {group.artist === null ? null : <Text font="subheadline" fontWeight="medium" lineLimit={1} foregroundStyle={ink}>{group.artist}</Text>}
      </VStack>
      <Spacer minLength={8} />
      {failed ? <Alert size={18} ink={ink} /> : null}
      {group.stage === "done"
        ? <Image systemName="checkmark" font={18} fontWeight="bold" foregroundStyle={ink} accessibilityLabel={t.common.done} />
        : <Text font={running ? 48 : 30} fontWeight="black" fontWidth="compressed" monospacedDigit lineLimit={1} fixedSize foregroundStyle={ink}>{`${done}/${group.items.length}`}</Text>}
      <Image
        systemName="chevron.down"
        font={12}
        fontWeight="bold"
        foregroundStyle={ink}
        opacity={0.6}
        rotationEffect={expanded ? 180 : 0}
        animation={{ animation: EXPAND, value: expanded }}
        accessibilityLabel={expanded ? t.common.collapse : t.common.expand}
      />
    </HStack>
  )

  return (
    <HStack
      spacing={0}
      frame={{ width: SCREEN_WIDTH, height }}
      contentShape="rect"
      onTapGesture={toggle}
      listRowInsets={0}
      listRowSeparator="hidden"
      {...rowActions({ running, retryable: group.items.some(isRetryable), cancel, retry })}
    >
      <Cover artwork={group.artwork} size={height} />
      <Filled width={SCREEN_WIDTH - height} minHeight={height} fraction={running ? fraction : null} paint={paintOf(group.artwork)} render={render} />
    </HStack>
  )
}

export function AlbumTrack({ app, item, paint, cancel, retry }: { app: AppController; item: QueueItem; paint: Paint; cancel: () => void; retry: () => void }) {
  useStrings()
  const live = useLiveItem(app, item) ?? item
  const stage = stageOf(live)
  const note = noteOf(live)
  const quiet = stage === "waiting" || stage === "cancelled"
  const { background, ink } = stage === "failed" ? inverted(paint) : paint

  const press = (): void => {
    if (!isRetryable(live)) return
    if (stage === "cancelled") retry()
    else void confirmRetry(live, retry)
  }

  return (
    <HStack
      spacing={0}
      frame={{ minWidth: SCREEN_WIDTH, maxWidth: SCREEN_WIDTH, minHeight: TRACK }}
      background={background}
      contentShape="rect"
      onTapGesture={press}
      listRowInsets={0}
      listRowSeparator="hidden"
      {...rowActions({ running: isRunning(live), retryable: isRetryable(live), cancel, retry })}
    >
      <HStack spacing={10} padding={{ horizontal: EDGE, vertical: 6 }}>
        <VStack alignment="leading" spacing={1} opacity={quiet ? 0.5 : 1}>
          <Text font="body" fontWeight="semibold" lineLimit={1} foregroundStyle={ink}>{live.media.title}</Text>
          {note === null ? null : <Note item={live} text={note} font="footnote" ink={ink} />}
        </VStack>
        <Spacer minLength={8} />
        <Mark item={live} size={30} ink={ink} />
      </HStack>
    </HStack>
  )
}
