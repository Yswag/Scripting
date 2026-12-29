import { Button, HStack, Image, ProgressView, Spacer, Text, VStack } from "scripting"
import type { NowPlaying } from "../../services/playback"
import type { AppController } from "./controller"
import { Cover } from "../shared/artwork"
import { useNowPlaying } from "../shared/playback"
import { SPOTIFY_TEXT, SPOTIFY_TEXT_MUTED, SPOTIFY_TEXT_SUBTLE, SPOTIFY_DANGER } from "../shared/theme"

const COVER = 32
const CONTROL = 44

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function Control({ symbol, label, disabled, press }: { symbol: string; label: string; disabled: boolean; press: () => void }) {
  return (
    <Button buttonStyle="plain" action={press} disabled={disabled} accessibilityLabel={label}>
      <Image
        systemName={symbol}
        font={18}
        fontWeight="bold"
        foregroundStyle={disabled ? SPOTIFY_TEXT_SUBTLE : SPOTIFY_TEXT}
        frame={{ width: CONTROL, height: CONTROL }}
        contentShape="rect"
      />
    </Button>
  )
}

function Track({ current }: { current: NowPlaying }) {
  return (
    <HStack spacing={10} padding={{ leading: 14 }} frame={{ maxWidth: "infinity", minHeight: CONTROL, alignment: "leading" }} contentShape="rect">
      <Cover url={current.track?.imageUrl ?? ""} size={COVER} />
      <VStack alignment="leading" spacing={0}>
        <Text font="subheadline" fontWeight="semibold" lineLimit={1} foregroundStyle={SPOTIFY_TEXT}>
          {current.track?.title ?? ""}
        </Text>
        {current.error !== "" ? (
          <Text font="caption" lineLimit={1} foregroundStyle={SPOTIFY_DANGER}>
            {current.error}
          </Text>
        ) : (current.track?.artist ?? "") !== "" ? (
          <Text font="caption" lineLimit={1} foregroundStyle={SPOTIFY_TEXT_MUTED}>
            {current.track?.artist ?? ""}
          </Text>
        ) : null}
      </VStack>
      <Spacer minLength={0} />
    </HStack>
  )
}

export function BottomBar({ app }: { app: AppController }) {
  const current = useNowPlaying(app)
  if (current === null || current.track === null) return null
  const command = (run: () => Promise<void>) => (): void => {
    void run().catch((error: unknown): void => {
      void Dialog.alert({ message: messageOf(error), buttonLabel: "關閉" })
    })
  }
  return (
    <HStack spacing={0} padding={{ trailing: 6 }}>
      <Track current={current} />
      {current.status === "loading" ? (
        <ProgressView frame={{ width: CONTROL, height: CONTROL }} />
      ) : (
        <Control
          symbol={current.status === "playing" ? "pause.fill" : "play.fill"}
          label={current.status === "playing" ? "暫停" : "播放"}
          disabled={false}
          press={command(() => app.playback().toggle())}
        />
      )}
      <Control
        symbol="forward.fill"
        label="下一首"
        disabled={!current.hasNext || current.status === "loading"}
        press={command(() => app.playback().next())}
      />
    </HStack>
  )
}
