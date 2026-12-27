import { Button, Capsule, HStack, Image, ProgressView, Text, ZStack } from "scripting"
import type { MediaRef } from "../../services/catalog"
import type { PlayRequest } from "../../services/playback"
import type { AppController } from "../app/controller"
import { useStrings } from "../i18n"
import { EDGE, inverted, SCREEN_WIDTH, type Paint } from "../shared/paint"
import { pressPlay, usePlaybackStatus } from "../shared/playback"

const GAP = 12
const HEIGHT = 50
const TOP = 4
const BOTTOM = 12

export const ACTIONS_HEIGHT = TOP + HEIGHT + BOTTOM

function Pill({ title, symbol, loading = false, disabled = false, paint, fill, press }: {
  title: string
  symbol: string
  loading?: boolean
  disabled?: boolean
  paint: Paint
  fill: number
  press: () => void
}) {
  return (
    <Button buttonStyle="plain" action={press} disabled={disabled}>
      <ZStack frame={{ maxWidth: "infinity", minHeight: HEIGHT, maxHeight: HEIGHT }} contentShape="capsule">
        <Capsule fill={paint.background} opacity={fill} />
        <HStack spacing={8}>
          {loading ? <ProgressView tint={paint.ink} /> : <Image systemName={symbol} font={16} fontWeight="black" foregroundStyle={paint.ink} />}
          <Text font={17} fontWeight="black" lineLimit={1} minScaleFactor={0.7} foregroundStyle={paint.ink}>{title}</Text>
        </HStack>
      </ZStack>
    </Button>
  )
}

function PlayPill({ app, source, request, paint }: { app: AppController; source: string; request: PlayRequest; paint: Paint }) {
  const t = useStrings().media
  const status = usePlaybackStatus(app, { source })
  return (
    <Pill
      title={status === "playing" ? t.pause : t.play}
      symbol={status === "playing" ? "pause.fill" : "play.fill"}
      loading={status === "loading"}
      paint={inverted(paint)}
      fill={1}
      press={() => { void pressPlay(app, status, request) }}
    />
  )
}

function DownloadPill({ app, pending, running, paint }: { app: AppController; pending: MediaRef[]; running: string[]; paint: Paint }) {
  const t = useStrings()
  const soft: Paint = { background: paint.ink, ink: paint.ink }
  const shared = { paint: soft, fill: 0.14 }
  if (pending.length > 0) return <Pill {...shared} title={t.media.download} symbol="arrow.down" press={() => app.download(pending)} />
  if (running.length > 0) return <Pill {...shared} title={t.common.cancel} symbol="stop.fill" press={() => running.forEach(id => app.cancel(id))} />
  return <Pill {...shared} title={t.media.downloaded} symbol="checkmark" disabled press={() => {}} />
}

export function CollectionActions({ app, source, request, pending, running, paint, canPlay, canDownload, hidden }: {
  app: AppController
  source: string
  request: PlayRequest
  pending: MediaRef[]
  running: string[]
  paint: Paint
  canPlay: boolean
  canDownload: boolean
  hidden: boolean
}) {
  return (
    <HStack
      spacing={GAP}
      padding={{ horizontal: EDGE, top: TOP, bottom: BOTTOM }}
      frame={{ width: SCREEN_WIDTH, height: ACTIONS_HEIGHT }}
      opacity={hidden ? 0 : 1}
      allowsHitTesting={!hidden}
      accessibilityHidden={hidden}
    >
      {canPlay ? <PlayPill app={app} source={source} request={request} paint={paint} /> : null}
      {canDownload ? <DownloadPill app={app} pending={pending} running={running} paint={paint} /> : null}
    </HStack>
  )
}
