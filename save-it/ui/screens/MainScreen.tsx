import {
  VStack,
  HStack,
  ZStack,
  Text,
  Spacer,
  Button,
  Image,
  TextField,
  Rectangle,
  RoundedRectangle,
  Circle,
  useState,
  useEffect,
  useRef,
} from "scripting"
import { parseTelegramLink } from "../../telegram/links"
import { isForwardable } from "../store"
import type { AppStore, Connection, MainState, SavedReceipt } from "../store"
import { useAppState } from "../useAppState"
import { usePalette, fonts, layout } from "../theme"
import { Header } from "../components/Header"
import { UnderlineField } from "../components/UnderlineField"
import { Cta } from "../components/Cta"
import { Seal } from "../components/Seal"
import { PostCard, PostSkeleton } from "../components/PostPreview"
import { destinationLabel, destinationLine } from "../destination-label"
import type { Destination } from "../gateway"
import type { UiError } from "../errors"
import { t, errorText } from "../i18n"

export interface MainActions {
  setLink: (value: string) => void
  save: () => void
  cancel: () => void
  paste: () => void
  openSettings?: () => void
}

const RECEIPT_MS = 1600
const CANCEL_GAP = 8

export interface LinkDescription {
  lead?: string
  text: string
  problem: boolean
}

export function describeLink(link: string, channelTitle: string | null = null): LinkDescription {
  if (!link.trim()) return { text: "", problem: false }
  const s = t().main.link
  const parsed = parseTelegramLink(link)
  if (!parsed) return { text: s.notTelegram, problem: true }
  if (parsed.kind === "invite") return { text: s.invite, problem: true }
  if (parsed.kind === "peer") return { text: s.peer, problem: true }
  const post = [
    s.post(parsed.messageId),
    ...(parsed.topicId ? [s.topic(parsed.topicId)] : []),
    ...(parsed.commentId ? [s.comment(parsed.commentId)] : []),
  ].join(" · ")
  if (channelTitle) return { lead: channelTitle, text: ` · ${post}`, problem: false }
  if (parsed.kind === "channelPost") return { text: `${s.publicChannel} · @${parsed.username} · ${post}`, problem: false }
  return { text: `${s.privateChannel} · ${post}`, problem: false }
}

function receiptLine(saved: SavedReceipt): string {
  const at = new Date(saved.at)
  const hh = `${at.getHours()}`.padStart(2, "0")
  const mm = `${at.getMinutes()}`.padStart(2, "0")
  const id = saved.savedId == null ? "" : ` · #${saved.savedId}`
  return `${destinationLine(saved.destination)}${id} · ${hh}:${mm}`
}

function progressFraction(main: MainState): number | null {
  const p = main.progress
  return p && p.total > 0 ? p.done / p.total : null
}

function ctaTitle(main: MainState): string {
  const s = t().main.cta
  if (main.forwarding === "waitingConnection") return s.waiting
  if (main.forwarding === "cancelling") return s.cancelling
  const fraction = progressFraction(main)
  if (main.forwarding === "sending" && fraction != null) return s.uploading(Math.floor(fraction * 100))
  if (main.forwarding === "sending") return s.saving
  return s.idle
}

function useShake(trigger: UiError | null): number {
  const [offset, setOffset] = useState(0)
  useEffect(() => {
    if (!trigger) return
    const steps = [-6, 6, -6, 6, -3, 0]
    const timers = steps.map((x, i) => setTimeout(() => setOffset(x), i * 40))
    return () => timers.forEach((t) => clearTimeout(t))
  }, [trigger])
  return offset
}

function PasteButton({ ready, onPress, disabled }: { ready: boolean; onPress: () => void; disabled: boolean }) {
  const p = usePalette()
  return (
    <Button action={onPress} buttonStyle="plain" disabled={disabled} accessibilityLabel={t().main.paste}>
      <ZStack frame={{ width: 36, height: 36 }}>
        <RoundedRectangle cornerRadius={18} fill={ready ? p.vermilion : p.soft} frame={{ width: 36, height: 36 }} />
        <Image systemName="doc.on.clipboard" foregroundStyle={ready ? p.paper : p.ink} />
      </ZStack>
    </Button>
  )
}

const CANCEL_STROKE = 1.5

function CancelButton({ enabled, onPress }: { enabled: boolean; onPress: () => void }) {
  const p = usePalette()
  return (
    <ZStack
      frame={{ width: layout.ctaHeight, height: layout.ctaHeight }}
      overlay={
        <Button
          action={onPress}
          buttonStyle="plain"
          allowsHitTesting={enabled}
          disabled={!enabled}
          accessibilityLabel={t().main.cancel}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        >
          <Rectangle
            fill="rgba(0,0,0,0.001)"
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            contentShape="rect"
          />
        </Button>
      }
    >
      <RoundedRectangle
        cornerRadius={2}
        fill={p.paper}
        stroke={{ shapeStyle: p.ink, strokeStyle: { lineWidth: CANCEL_STROKE } }}
        padding={CANCEL_STROKE / 2}
        frame={{ width: layout.ctaHeight, height: layout.ctaHeight }}
      />
      <Image systemName="xmark" font={17} fontWeight="semibold" foregroundStyle={p.ink} />
    </ZStack>
  )
}

function Footer({ connection }: { connection: Connection }) {
  const p = usePalette()
  return (
    <HStack spacing={8}>
      <Circle fill={connection === "connected" ? p.ink : p.muted} frame={{ width: 6, height: 6 }} />
      <Text font={fonts.mono(11)} foregroundStyle={p.muted}>{t().main.connection[connection]}</Text>
      <Spacer />
    </HStack>
  )
}

function Receipt({ saved, onLanded }: { saved: SavedReceipt; onLanded: () => void }) {
  const p = usePalette()
  return (
    <VStack spacing={0} frame={{ maxWidth: "infinity" }}>
      <Seal onLanded={onLanded} />
      <Text font={fonts.ping(20, "Semibold")} foregroundStyle={p.ink} padding={{ top: 16 }}>
        {saved.destination ? t().main.savedToDestination : t().main.savedToSavedMessages}
      </Text>
      <Text
        font={fonts.mono(12)}
        foregroundStyle={p.muted}
        padding={{ top: 8, horizontal: layout.margin }}
        lineLimit={1}
        truncationMode="middle"
      >
        {receiptLine(saved)}
      </Text>
    </VStack>
  )
}

export function MainView({
  main,
  connection,
  destination,
  actions,
  onSealLanded,
}: {
  main: MainState
  connection: Connection
  destination: Destination | null
  actions: MainActions
  onSealLanded?: () => void
}) {
  const p = usePalette()
  const [focused, setFocused] = useState(false)
  const busy = main.forwarding !== "idle"
  const described = describeLink(main.link, main.channelTitle)
  const hint = main.error ? errorText(main.error) : described.text
  const hintIsProblem = main.error !== null || described.problem
  const shake = useShake(main.error)
  const label = destinationLabel(destination)
  const previewPhase = main.post ? "ready" : main.postLoading ? "loading" : "none"
  const cancellable = main.cancellable

  return (
    <VStack
      spacing={0}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
      background={<Rectangle fill={p.paper} ignoresSafeArea={true} />}
      interactiveDismissDisabled={busy}
      safeAreaInset={{
        bottom: {
          content: (
            <VStack
              spacing={12}
              frame={{ maxWidth: "infinity" }}
              padding={{ horizontal: layout.margin, bottom: 12, top: 8 }}
              background={<Rectangle fill={p.paper} ignoresSafeArea={true} />}
            >
              <HStack
                spacing={cancellable ? CANCEL_GAP : 0}
                animation={{ animation: Animation.smooth({ duration: 0.3 }), value: cancellable }}
              >
                <Cta
                  title={ctaTitle(main)}
                  enabled={isForwardable(main.link)}
                  busy={busy}
                  progress={progressFraction(main)}
                  onPress={actions.save}
                />
                <ZStack
                  frame={{ width: cancellable ? layout.ctaHeight : 0, height: layout.ctaHeight, alignment: "leading" }}
                  clipped={true}
                  opacity={cancellable ? 1 : 0}
                >
                  <CancelButton enabled={cancellable} onPress={actions.cancel} />
                </ZStack>
              </HStack>
              <Footer connection={connection} />
            </VStack>
          ),
        },
      }}
    >
      <Header onSettings={actions.openSettings} />
      {main.saved ? (
        <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }} transition={Transition.opacity()}>
          <Spacer />
          <Receipt saved={main.saved} onLanded={() => onSealLanded?.()} />
          <Spacer />
        </VStack>
      ) : (
        <VStack
          alignment="leading"
          spacing={0}
          padding={{ horizontal: layout.margin, top: 34 }}
          transition={Transition.opacity()}
          animation={{ animation: Animation.easeOut(0.2), value: previewPhase }}
        >
          <Text font={fonts.mono(11)} foregroundStyle={p.muted} lineLimit={1} truncationMode="tail">
            {label.parent ? `TELEGRAM → ${label.parent} ›` : "TELEGRAM →"}
          </Text>
          <Text
            font={fonts.title(36)}
            foregroundStyle={p.ink}
            padding={{ top: 10 }}
            lineSpacing={2}
            lineLimit={2}
            truncationMode="tail"
            fixedSize={{ horizontal: false, vertical: true }}
          >
            {label.name}
          </Text>
          <VStack padding={{ top: 34 }} offset={{ x: shake, y: 0 }}>
            <UnderlineField
              focused={focused}
              trailing={<PasteButton ready={main.clipboardReady} onPress={actions.paste} disabled={busy} />}
            >
              <TextField
                title=""
                value={main.link}
                onChanged={actions.setLink}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                keyboardType="URL"
                textContentType="URL"
                textInputAutocapitalization="never"
                autocorrectionDisabled={true}
                submitLabel="send"
                onSubmit={actions.save}
                frame={{ maxWidth: "infinity" }}
                font={fonts.mono(14)}
                foregroundStyle={p.ink}
                tint={p.ink}
                disabled={busy}
              />
            </UnderlineField>
          </VStack>
          {!main.error && described.lead ? (
            <HStack spacing={0} padding={{ top: 10 }} frame={{ minHeight: 16, alignment: "leading" }}>
              <Text font={fonts.mono(11)} foregroundStyle={p.muted} lineLimit={1} truncationMode="tail">
                {described.lead}
              </Text>
              <Text font={fonts.mono(11)} foregroundStyle={p.muted} lineLimit={1} layoutPriority={1}>
                {described.text}
              </Text>
            </HStack>
          ) : (
            <Text
              font={fonts.mono(11)}
              foregroundStyle={hintIsProblem ? p.vermilion : p.muted}
              padding={{ top: 10 }}
              frame={{ minHeight: 16, alignment: "leading" }}
            >
              {hint}
            </Text>
          )}
          {main.post ? (
            <VStack padding={{ top: 24 }} transition={Transition.opacity()}>
              <PostCard post={main.post} />
            </VStack>
          ) : main.postLoading ? (
            <VStack padding={{ top: 24 }} transition={Transition.opacity()}>
              <PostSkeleton />
            </VStack>
          ) : null}
          <Spacer />
        </VStack>
      )}
    </VStack>
  )
}

function useMainFeedback(store: AppStore, main: MainState): void {
  const lastError = useRef<UiError | null>(null)
  useEffect(() => {
    if (main.error && main.error !== lastError.current) HapticFeedback.notificationError()
    lastError.current = main.error
  }, [main.error])
  useEffect(() => {
    if (main.forwarding === "sending") HapticFeedback.mediumImpact()
  }, [main.forwarding])
  useEffect(() => {
    if (!main.saved) return
    HapticFeedback.notificationSuccess()
    const timer = setTimeout(() => withAnimation(Animation.easeOut(0.25), () => store.dismissReceipt()), RECEIPT_MS)
    return () => clearTimeout(timer)
  }, [main.saved?.at])
}

export function MainScreen({ store, onOpenSettings }: { store: AppStore; onOpenSettings?: () => void }) {
  const { main, connection, destination } = useAppState(store)
  useMainFeedback(store, main)
  return (
    <MainView
      main={main}
      connection={connection}
      destination={destination}
      onSealLanded={() => HapticFeedback.heavyImpact()}
      actions={{
        setLink: (v) => store.setLink(v),
        save: () => void store.save(),
        cancel: () => {
          HapticFeedback.lightImpact()
          store.cancelSave()
        },
        paste: () => void store.pasteFromClipboard(),
        openSettings: onOpenSettings,
      }}
    />
  )
}
