import {
  HStack,
  Image,
  ProgressView,
  Rectangle,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import type { DeviceCode } from "../services/spotify"
import { errorText, type AppController } from "./app/controller"
import {
  SPOTIFY_BG,
  SPOTIFY_DANGER,
  SPOTIFY_GREEN,
  SPOTIFY_SURFACE,
  SPOTIFY_TEXT,
  SPOTIFY_TEXT_MUTED,
  cardBackground,
} from "./shared/theme"
import { PrimaryPillButton, SecondaryPillButton } from "./shared/ui"

type LoginStatus = "starting" | "waiting" | "failed"

export function LoginScreen({ app, onComplete }: { app: AppController; onComplete: () => void }) {
  const [device, setDevice] = useState<DeviceCode | null>(null)
  const [status, setStatus] = useState<LoginStatus>("starting")
  const [error, setError] = useState<string>("")
  const [copied, setCopied] = useState<boolean>(false)
  const mounted = useRef<boolean>(true)
  const attempt = useRef<number>(0)

  const begin = (): void => {
    const current: number = (attempt.current as number) + 1
    attempt.current = current
    setStatus("starting")
    setError("")
    setDevice(null)
    setCopied(false)
    void (async (): Promise<void> => {
      try {
        const code: DeviceCode = await app.startLogin()
        if (!mounted.current || attempt.current !== current) return
        setDevice(code)
        setStatus("waiting")
        await app.pollLogin(code)
        if (mounted.current && attempt.current === current) onComplete()
      } catch (failure) {
        if (!mounted.current || attempt.current !== current) return
        setError(errorText(failure))
        setStatus("failed")
      }
    })()
  }

  useEffect(() => {
    mounted.current = true
    begin()
    return (): void => { mounted.current = false }
  }, [])

  const copyCode = (): void => {
    if (device === null) return
    void Pasteboard.setString(device.userCode)
    setCopied(true)
  }

  return (
    <ZStack
      navigationTitle="登入 Spotify"
      navigationBarTitleDisplayMode="inline"
      onDisappear={() => {
        mounted.current = false
        app.discardPendingDownloads()
      }}
    >
      <Rectangle fill={SPOTIFY_BG} ignoresSafeArea={true} />
      <ScrollView scrollIndicator="hidden">
        <VStack alignment="center" spacing={20} padding={{ top: 36, horizontal: 20, bottom: 36 }} frame={{ maxWidth: "infinity" }}>
          <Image systemName="waveform.circle.fill" font={56} foregroundStyle={SPOTIFY_GREEN} />

          {device === null ? (
            <VStack alignment="center" spacing={14} padding={24} frame={{ maxWidth: "infinity" }} background={cardBackground(SPOTIFY_SURFACE, 14)}>
              {status === "failed" ? (
                <>
                  <Text font="footnote" foregroundStyle={SPOTIFY_DANGER} multilineTextAlignment="center">
                    {error}
                  </Text>
                  <PrimaryPillButton title="重試" action={begin} />
                </>
              ) : (
                <HStack spacing={10}>
                  <ProgressView tint={SPOTIFY_GREEN} />
                  <Text font="subheadline" foregroundStyle={SPOTIFY_TEXT_MUTED}>
                    取得授權碼…
                  </Text>
                </HStack>
              )}
            </VStack>
          ) : (
            <>
              <VStack
                alignment="center"
                spacing={12}
                padding={{ horizontal: 20, vertical: 24 }}
                frame={{ maxWidth: "infinity" }}
                background={cardBackground(SPOTIFY_SURFACE, 14)}
              >
                <Text font="largeTitle" fontWeight="bold" monospaced kerning={3} foregroundStyle={SPOTIFY_TEXT} textSelection>
                  {device.userCode}
                </Text>
                <Text font="caption" foregroundStyle={SPOTIFY_TEXT_MUTED} multilineTextAlignment="center" textSelection>
                  {device.verificationUrlComplete}
                </Text>
                <HStack spacing={10} padding={{ top: 6 }}>
                  <PrimaryPillButton
                    title="開啟授權頁"
                    systemImage="safari"
                    action={() => { void Safari.openURL(device.verificationUrlComplete) }}
                  />
                  <SecondaryPillButton
                    title={copied ? "已複製" : "複製"}
                    systemImage={copied ? "checkmark" : "doc.on.doc"}
                    action={copyCode}
                  />
                </HStack>
              </VStack>

              <HStack spacing={10} padding={{ top: 4 }}>
                <Spacer />
                {status === "failed" ? (
                  <VStack alignment="center" spacing={12}>
                    <Text font="footnote" foregroundStyle={SPOTIFY_DANGER} multilineTextAlignment="center">
                      {error}
                    </Text>
                    <SecondaryPillButton title="重新取得" action={begin} />
                  </VStack>
                ) : (
                  <>
                    <ProgressView tint={SPOTIFY_GREEN} />
                    <Text font="subheadline" foregroundStyle={SPOTIFY_TEXT_MUTED}>
                      等待授權…
                    </Text>
                  </>
                )}
                <Spacer />
              </HStack>
            </>
          )}
        </VStack>
      </ScrollView>
    </ZStack>
  )
}
