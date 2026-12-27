import { Button, HStack, Image, ProgressView, Rectangle, Spacer, Text, VStack, ZStack, useRef } from "scripting"
import type { NowPlaying, Playback } from "../../services/playback"
import { useStrings } from "../i18n"
import { useBarAction, type BarAction } from "../shared/bottom-bar"
import { Cover } from "../shared/cover"
import { SELECTION } from "../shared/motion"
import { useNowPlaying } from "../shared/playback"
import { albumRouteOf, type OpenRoute } from "../shared/route"
import type { AppController } from "./controller"

const COVER = 32
const CONTROL = 44
const RISE = 10

function Control({ symbol, label, disabled, press }: { symbol: string; label: string; disabled: boolean; press: () => void }) {
  return (
    <Button buttonStyle="plain" action={press} disabled={disabled} accessibilityLabel={label}>
      <Image systemName={symbol} font={18} fontWeight="bold" foregroundStyle={disabled ? "tertiaryLabel" : "label"} frame={{ width: CONTROL, height: CONTROL }} contentShape="rect" />
    </Button>
  )
}

function Track({ current }: { current: NowPlaying | null }) {
  const t = useStrings().media
  return (
    <HStack spacing={10} padding={{ leading: 14 }} frame={{ maxWidth: "infinity", minHeight: CONTROL, alignment: "leading" }} contentShape="rect">
      <Cover artwork={current?.media?.artwork ?? null} size={COVER} />
      {current === null ? <Text font="subheadline" fontWeight="semibold" foregroundStyle="secondaryLabel">{t.idle}</Text> : (
        <VStack alignment="leading" spacing={0}>
          <Text font="subheadline" fontWeight="semibold" lineLimit={1} foregroundStyle="label">{current.title}</Text>
          {current.artist === null ? null : <Text font="caption" lineLimit={1} foregroundStyle="secondaryLabel">{current.artist}</Text>}
        </VStack>
      )}
      <Spacer minLength={0} />
    </HStack>
  )
}

function Player({ app, open }: { app: AppController; open: OpenRoute }) {
  const t = useStrings().media
  const current = useNowPlaying(app)
  const media = current?.media ?? null
  const route = media === null ? null : albumRouteOf(media)
  const track = <Track current={current} />
  const command = (run: (playback: Playback) => Promise<void>) => (): void => {
    app.engine().then(({ playback }) => run(playback)).catch(() => {})
  }
  return (
    <HStack spacing={0} padding={{ trailing: 6 }}>
      {route === null ? track : <Button buttonStyle="plain" action={() => open(route)}>{track}</Button>}
      {current?.status === "loading"
        ? <ProgressView frame={{ width: CONTROL, height: CONTROL }} />
        : <Control symbol={current?.status === "playing" ? "pause.fill" : "play.fill"} label={current?.status === "playing" ? t.pause : t.play} disabled={current === null} press={command(playback => playback.toggle())} />}
      <Control symbol="forward.fill" label={t.next} disabled={current === null || current.status === "loading"} press={command(playback => playback.next())} />
    </HStack>
  )
}

function DownloadChosen({ action, shown }: { action: BarAction; shown: boolean }) {
  const t = useStrings().collection
  const { count, paint, press } = action
  return (
    <Button buttonStyle="plain" action={press} disabled={count === 0} sensoryFeedback={{ trigger: count, feedback: "selection" }}>
      <ZStack frame={{ maxWidth: "infinity", maxHeight: "infinity", minHeight: CONTROL }} contentShape="rect">
        <Rectangle fill={paint.ink} />
        <HStack spacing={8} offset={{ x: 0, y: shown ? 0 : RISE }}>
          <Image systemName="arrow.down" font={17} fontWeight="black" foregroundStyle={paint.background} />
          <Text font={18} fontWeight="black" monospacedDigit contentTransition="numericText" foregroundStyle={paint.background}>{t.download(count)}</Text>
        </HStack>
      </ZStack>
    </Button>
  )
}

export function BottomBar({ app, open }: { app: AppController; open: OpenRoute }) {
  const action = useBarAction()
  const last = useRef<BarAction | null>(null)
  if (action !== null) last.current = action
  const choosing = action !== null
  const latest = action ?? last.current as BarAction | null
  return (
    <ZStack animation={{ animation: SELECTION, value: choosing }}>
      <VStack spacing={0} opacity={choosing ? 0 : 1} offset={{ x: 0, y: choosing ? -RISE : 0 }} allowsHitTesting={!choosing} accessibilityHidden={choosing}>
        <Player app={app} open={open} />
      </VStack>
      <VStack spacing={0} opacity={choosing ? 1 : 0} allowsHitTesting={choosing} accessibilityHidden={!choosing}>
        {latest === null ? null : <DownloadChosen action={latest} shown={choosing} />}
      </VStack>
    </ZStack>
  )
}
