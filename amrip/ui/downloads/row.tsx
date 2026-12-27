import { HStack, Spacer, Text, VStack, type Color, type VirtualNode } from "scripting"
import type { QueueItem } from "../../services/queue"
import type { AppController } from "../app/controller"
import { useStrings } from "../i18n"
import { Cover } from "../shared/cover"
import { Filled } from "../shared/filled"
import { inverted, paintOf, SCREEN_WIDTH } from "../shared/paint"
import { fractionOf, stageOf, useLiveItem } from "../shared/queue"
import { confirmRetry, isRetryable, isRunning, Mark, Note, noteOf, rowActions } from "./status"

const TALL = 132
const SHORT = 76
const PAD = 14

export function DownloadRow({ app, item, cancel, retry }: { app: AppController; item: QueueItem; cancel: () => void; retry: () => void }) {
  useStrings()
  const live = useLiveItem(app, item) ?? item
  const stage = stageOf(live)
  const active = stage === "active"
  const height = active ? TALL : SHORT
  const paint = paintOf(live.media.artwork)
  const subtitle = noteOf(live) ?? live.media.artist

  const render = (ink: Color): VirtualNode => (
    <HStack spacing={10} padding={{ horizontal: PAD }} opacity={stage === "cancelled" ? 0.5 : 1}>
      <VStack alignment="leading" spacing={2}>
        <Text font={active ? "title2" : "headline"} fontWeight={active ? "black" : "bold"} lineLimit={active ? 2 : 1} foregroundStyle={ink}>{live.media.title}</Text>
        {subtitle === null ? null : <Note item={live} text={subtitle} font="subheadline" ink={ink} />}
      </VStack>
      <Spacer minLength={8} />
      <Mark item={live} size={60} ink={ink} />
    </HStack>
  )

  const press = (): void => {
    if (!isRetryable(live)) return
    if (stage === "cancelled") retry()
    else void confirmRetry(live, retry)
  }

  return (
    <HStack
      spacing={0}
      frame={{ width: SCREEN_WIDTH, height }}
      contentShape="rect"
      onTapGesture={press}
      listRowInsets={0}
      listRowSeparator="hidden"
      {...rowActions({ running: isRunning(live), retryable: isRetryable(live), cancel, retry })}
    >
      <Cover artwork={live.media.artwork} size={height} />
      <Filled
        width={SCREEN_WIDTH - height}
        minHeight={height}
        fraction={active ? fractionOf(live) : null}
        paint={stage === "failed" ? inverted(paint) : paint}
        render={render}
      />
    </HStack>
  )
}
