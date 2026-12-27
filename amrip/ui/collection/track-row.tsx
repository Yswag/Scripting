import { Button, Circle, HStack, Image, Rectangle, Spacer, Text, VStack, ZStack, type Color, type VirtualNode } from "scripting"
import type { MediaRef } from "../../services/catalog"
import type { PlayRequest } from "../../services/playback"
import type { AppController } from "../app/controller"
import { useStrings, type Strings } from "../i18n"
import { Cover } from "../shared/cover"
import { AudioBadge, type AudioLabel } from "../shared/audio-badge"
import { isRunningStage, useLiveDownload, type MediaDownload } from "../shared/downloads"
import { Filled } from "../shared/filled"
import { faceOf, pressDownload } from "../shared/media-action"
import { EDGE, SCREEN_WIDTH, type Paint } from "../shared/paint"
import { PlaybackBadge } from "../shared/play-button"
import { pressPlay, usePlayable, usePlaybackStatus, type PlaybackStatus } from "../shared/playback"
import { isDownloadable } from "../shared/queue"

const NUMBER = 42
const COVER = 48
const HEIGHT = 64
const CONTROL = 44
const DISC = 34
const INSET = EDGE - 8

const PLAYBACK_SYMBOLS: Record<PlaybackStatus, string> = { loading: "ellipsis", playing: "waveform", paused: "play.fill" }

export type TrackLeading = "number" | "cover"

export type TrackMode = "play" | "locked" | { selected: boolean; toggle: () => void }

function duration(milliseconds: number | null): string {
  if (milliseconds === null) return ""
  const seconds = Math.round(milliseconds / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

function trailing(media: MediaRef, t: Strings): string {
  if (!isDownloadable(media)) return "MV"
  return media.playable ? duration(media.durationMs) : t.collection.unavailable
}

export function TrackRow({ app, media, number, leading, showArtist, audioLabels, download, paint, mode, request }: {
  app: AppController
  media: MediaRef
  number: number
  leading: TrackLeading
  showArtist: boolean
  audioLabels: AudioLabel[]
  download: MediaDownload | null
  paint: Paint
  mode: TrackMode
  request: PlayRequest
}) {
  const t = useStrings()
  const live = useLiveDownload(app, download)
  const { stage, fraction } = live
  const isPlayable = usePlayable(app)
  const playback = usePlaybackStatus(app, { media })
  const available = isDownloadable(media) && media.playable
  const selection = typeof mode === "object" ? mode : null
  const face = faceOf(stage, paint.ink, t.media)
  const running = isRunningStage(stage)
  const symbol = running && mode === "locked" ? "clock" : face.symbol

  const control = (ink: Color): VirtualNode => (
    <ZStack frame={{ width: CONTROL, height: CONTROL }}>
      <Circle fill={ink} opacity={mode === "play" && stage !== "done" ? 0.14 : 0} frame={{ width: DISC, height: DISC }} />
      <Image systemName={symbol} font={running && mode === "play" ? 11 : 15} fontWeight="bold" foregroundStyle={ink} opacity={selection === null ? 1 : 0} scaleEffect={selection === null ? 1 : 0.4} />
      <Image systemName={selection === null || selection.selected ? "checkmark.circle.fill" : "circle"} font={24} foregroundStyle={ink} contentTransition="symbolEffectReplace" opacity={selection === null ? 0 : 1} scaleEffect={selection === null ? 0.4 : 1} />
    </ZStack>
  )

  const lead = (ink: Color): VirtualNode => leading === "cover" ? (
    <ZStack frame={{ width: COVER, height: COVER }} padding={{ trailing: 4 }}>
      <Cover artwork={media.artwork} size={COVER} />
      {playback === null ? null : <PlaybackBadge status={playback} />}
    </ZStack>
  ) : (
    <HStack frame={{ width: NUMBER, alignment: "leading" }}>
      {playback === null
        ? <Text font={34} fontWeight="black" fontWidth="compressed" monospacedDigit lineLimit={1} minScaleFactor={0.6} foregroundStyle={ink}>{String(number)}</Text>
        : <Image systemName={PLAYBACK_SYMBOLS[playback]} font={20} fontWeight="bold" foregroundStyle={ink} />}
    </HStack>
  )

  const artist = showArtist ? media.artist : null

  const render = (ink: Color): VirtualNode => (
    <HStack spacing={8} padding={{ leading: EDGE, trailing: available ? INSET : EDGE, vertical: 8 }}>
      {lead(ink)}
      <VStack alignment="leading" spacing={audioLabels.length === 0 ? 1 : 3}>
        <Text font="headline" lineLimit={1} foregroundStyle={ink}>{media.title}</Text>
        {artist === null && audioLabels.length === 0 ? null : (
          <HStack spacing={7}>
            {artist === null ? null : <Text font="subheadline" lineLimit={1} foregroundStyle={ink}>{artist}</Text>}
            {audioLabels.length === 0 ? null : (
              <HStack spacing={4}>
                {audioLabels.map(label => <AudioBadge key={label} label={label} ink={ink} />)}
              </HStack>
            )}
          </HStack>
        )}
      </VStack>
      <Spacer minLength={4} />
      <Text font="subheadline" fontWeight={available ? "regular" : "bold"} monospacedDigit fixedSize foregroundStyle={ink}>{trailing(media, t)}</Text>
      {available ? control(ink) : null}
    </HStack>
  )

  const content = (
    <VStack spacing={0} opacity={available ? 1 : 0.34} contentShape="rect">
      <Filled width={SCREEN_WIDTH} minHeight={HEIGHT} fraction={stage === "active" ? fraction : null} paint={paint} render={render} />
    </VStack>
  )

  const canPlay = mode === "play" && isPlayable(media)
  const press = (): void => {
    if (selection !== null) selection.toggle()
    else if (canPlay) void pressPlay(app, playback, request)
  }
  return (
    <ZStack alignment="trailing">
      <Button
        buttonStyle="plain"
        action={press}
        allowsHitTesting={selection !== null || canPlay}
        accessibilityHidden={selection !== null}
        accessibilityHint={canPlay ? playback === "playing" ? t.media.pause : t.media.play : ""}
        overlay={
          <Rectangle
            fill="rgba(0,0,0,0.001)"
            allowsHitTesting={false}
            accessibilityHidden={selection === null}
            accessibilityLabel={media.title}
            accessibilityAddTraits={selection?.selected === true ? ["isButton", "isSelected"] : ["isButton"]}
          />
        }
      >
        {content}
      </Button>
      {mode === "play" && available && stage !== "done" ? (
        <Button buttonStyle="plain" action={() => pressDownload(app, media, live)} accessibilityLabel={`${face.label} ${media.title}`}>
          <Rectangle fill="rgba(0,0,0,0.001)" frame={{ width: CONTROL + INSET, height: HEIGHT }} contentShape="rect" />
        </Button>
      ) : null}
    </ZStack>
  )
}
