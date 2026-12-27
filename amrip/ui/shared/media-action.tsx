import { Button, Circle, Image, ZStack, type Color } from "scripting"
import type { MediaRef } from "../../services/catalog"
import type { AppController } from "../app/controller"
import { useStrings, type Strings } from "../i18n"
import { isRunningStage, useLiveDownload, type LiveDownload, type MediaDownload } from "./downloads"
import type { Paint } from "./paint"
import type { Stage } from "./queue"

const TARGET = 44
const DISC = 36
const LARGE_TARGET = 64
const LARGE_DISC = 60
const RING = 3

interface Face {
  symbol: string
  label: string
  color: Color
}

export function pressDownload(app: AppController, media: MediaRef, { stage, itemId }: LiveDownload): void {
  if (itemId !== null && isRunningStage(stage)) app.cancel(itemId)
  else if (stage !== "done") app.download([media])
}

export function faceOf(stage: Stage | null, ink: Color, t: Strings["media"]): Face {
  switch (stage) {
    case null: return { symbol: "arrow.down", label: t.download, color: ink }
    case "waiting":
    case "active": return { symbol: "stop.fill", label: t.cancel, color: ink }
    case "done": return { symbol: "checkmark", label: t.downloaded, color: ink }
    case "failed": return { symbol: "exclamationmark.arrow.circlepath", label: t.retry, color: "systemRed" }
    case "cancelled": return { symbol: "arrow.clockwise", label: t.again, color: ink }
  }
}

export function MediaAction({ app, media, download, paint = null }: { app: AppController; media: MediaRef; download: MediaDownload | null; paint?: Paint | null }) {
  const t = useStrings()
  const target = paint === null ? TARGET : LARGE_TARGET
  const disc = paint === null ? DISC : LARGE_DISC
  const ink: Color = paint?.ink ?? "label"
  const live = useLiveDownload(app, download)
  const { stage, fraction } = live
  const running = isRunningStage(stage)
  const face = faceOf(stage, ink, t.media)

  return (
    <Button buttonStyle="plain" action={() => pressDownload(app, media, live)} disabled={stage === "done"} accessibilityLabel={face.label}>
      <ZStack frame={{ width: target, height: target }} contentShape="circle">
        {stage === "done" ? null : <Circle fill={paint === null ? "tertiarySystemFill" : ink} opacity={paint === null ? 1 : 0.14} frame={{ width: disc, height: disc }} />}
        {running ? (
          <Circle
            trim={{ from: 0, to: Math.max(0.02, fraction) }}
            stroke={{ shapeStyle: ink, strokeStyle: { lineWidth: RING, lineCap: "round" } }}
            frame={{ width: disc - RING, height: disc - RING }}
            rotationEffect={-90}
            animation={{ animation: Animation.linear(0.2), value: fraction }}
          />
        ) : null}
        <Image systemName={face.symbol} font={(running ? 0.31 : 0.44) * disc} fontWeight="bold" foregroundStyle={face.color} />
      </ZStack>
    </Button>
  )
}
