import { Button, HStack, Image, Text, type Color, type VirtualNode } from "scripting"
import type { QueueItem } from "../../services/queue"
import { strings } from "../i18n"
import { explain } from "../shared/errors"
import { fractionOf, stageOf } from "../shared/queue"

function isUnavailable(item: QueueItem): boolean {
  return item.skipReason === "not-found" || item.skipReason === "not-streamable"
}

function reasonOf(item: QueueItem): string {
  if (item.status === "unsupported") return strings().downloads.musicVideo
  if (isUnavailable(item)) return strings().downloads.unavailable
  return item.message === null ? strings().downloads.unknown : explain(item.message)
}

export function noteOf(item: QueueItem): string | null {
  const stage = stageOf(item)
  if (stage === "failed") return reasonOf(item)
  if (item.skipReason === "exists") return strings().downloads.exists
  if (stage === "done" && item.warnings.length > 0) return strings().downloads.missing(item.warnings.map(warning => warning.kind))
  if (stage === "done" && item.substituteAlbum !== null) return strings().downloads.substitute(item.substituteAlbum)
  return null
}

export function isRetryable(item: QueueItem): boolean {
  const stage = stageOf(item)
  if (stage === "cancelled") return true
  return stage === "failed" && item.status !== "unsupported" && !isUnavailable(item)
}

export function isRunning(item: QueueItem): boolean {
  const stage = stageOf(item)
  return stage === "active" || stage === "waiting"
}

export async function confirmRetry(item: QueueItem, retry: () => void): Promise<void> {
  const again = await Dialog.confirm({ title: item.media.title, message: reasonOf(item), confirmLabel: strings().common.retry, cancelLabel: strings().common.close })
  if (again === true) retry()
}

export function rowActions({ running, retryable, cancel, retry }: { running: boolean; retryable: boolean; cancel: () => void; retry: () => void }) {
  const actions: VirtualNode[] = []
  if (running) actions.push(<Button title={strings().common.cancel} systemImage="xmark" tint="systemRed" action={cancel} />)
  if (retryable) actions.push(<Button title={strings().common.retry} systemImage="arrow.clockwise" tint="systemBlue" action={retry} />)
  return {
    trailingSwipeActions: { allowsFullSwipe: true, actions },
    contextMenu: actions.length === 0 ? undefined : { menuItems: <>{actions}</> },
  }
}

export function Alert({ size, ink }: { size: number; ink: Color }) {
  return <Image systemName="exclamationmark.triangle.fill" font={size} foregroundStyle={ink} accessibilityLabel={strings().common.failed} />
}

export function Note({ item, text, font, ink }: { item: QueueItem; text: string; font: "subheadline" | "footnote"; ink: Color }) {
  return (
    <HStack spacing={5}>
      {stageOf(item) === "failed" ? <Alert size={12} ink={ink} /> : null}
      <Text font={font} fontWeight="medium" lineLimit={1} foregroundStyle={ink}>{text}</Text>
    </HStack>
  )
}

export function Mark({ item, size, ink }: { item: QueueItem; size: number; ink: Color }) {
  const stage = stageOf(item)
  if (stage === "active") {
    const percent = Math.round(fractionOf(item) * 100)
    return percent === 0 ? null : <Text font={size} fontWeight="black" fontWidth="compressed" monospacedDigit foregroundStyle={ink}>{String(percent)}</Text>
  }
  if (stage === "done") return <Image systemName="checkmark" font={18} fontWeight="bold" foregroundStyle={ink} accessibilityLabel={strings().common.done} />
  if (isRetryable(item)) return <Image systemName="arrow.clockwise" font={18} fontWeight="bold" foregroundStyle={ink} accessibilityLabel={strings().common.retry} />
  return null
}
