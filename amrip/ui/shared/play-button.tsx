import { Button, Circle, Image, ProgressView, ZStack } from "scripting"
import type { Artwork } from "../../services/catalog"
import type { PlaybackTarget, PlayRequest } from "../../services/playback"
import type { AppController } from "../app/controller"
import { useStrings } from "../i18n"
import { Cover } from "./cover"
import type { Paint } from "./paint"
import { pressPlay, usePlaybackStatus, type PlaybackStatus } from "./playback"

const BADGE = 26

export function PlayDisc({ app, target, request, paint, size }: { app: AppController; target: PlaybackTarget; request: PlayRequest; paint: Paint; size: number }) {
  const t = useStrings().media
  const status = usePlaybackStatus(app, target)
  return (
    <Button buttonStyle="plain" action={() => { void pressPlay(app, status, request) }} accessibilityLabel={status === "playing" ? t.pause : t.play}>
      <ZStack frame={{ width: size, height: size }} contentShape="circle">
        <Circle fill={paint.background} frame={{ width: size, height: size }} />
        {status === "loading"
          ? <ProgressView tint={paint.ink} />
          : <Image systemName={status === "playing" ? "pause.fill" : "play.fill"} font={size * 0.4} fontWeight="bold" foregroundStyle={paint.ink} />}
      </ZStack>
    </Button>
  )
}

export function PlaybackBadge({ status }: { status: PlaybackStatus | null }) {
  return (
    <ZStack frame={{ width: BADGE, height: BADGE }}>
      <Circle fill="black" opacity={0.55} frame={{ width: BADGE, height: BADGE }} />
      {status === "loading"
        ? <ProgressView tint="white" controlSize="mini" />
        : <Image systemName={status === "playing" ? "waveform" : "play.fill"} font={11} fontWeight="bold" foregroundStyle="white" />}
    </ZStack>
  )
}

export function PlayableCover({ artwork, status, size }: { artwork: Artwork | null; status: PlaybackStatus | null; size: number }) {
  return (
    <ZStack frame={{ width: size, height: size }}>
      <Cover artwork={artwork} size={size} />
      <PlaybackBadge status={status} />
    </ZStack>
  )
}
