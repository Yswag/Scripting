// The pairing card, drawn where a person who is in Settings can still read it.
//
// Pairing this iPhone means confirming a prompt in Settings with the app behind it, so a card inside
// the app arrives at exactly the wrong moment. A Live Activity is drawn by the system from the
// registration below and survives this app being suspended, which is the same reason the original
// app shows its code this way. Pairing now asks for no code, so the card carries the instruction
// instead — and still tells the code if a build falls back to one.
//
// The name and place are not a choice: `live_activity.tsx` at the project root is the capability file
// the Scripting App loads to render one, so this file is also evaluated by the extension — where
// there is no catalogue and no `t`. Every string in the state below is therefore already translated
// by the app (see `createPairingSurface`), and this file only lays it out.
import {
  AppEvents, Gauge, HStack, Image, LiveActivity, LiveActivityUI, LiveActivityUIExpandedBottom,
  LiveActivityUIExpandedCenter, LiveActivityUIExpandedLeading, LiveActivityUIExpandedTrailing, ProgressView,
  Spacer, Text, VStack, ZStack, type Color, type LiveActivityUIBuilder, type ScenePhase,
} from "scripting"
import { t, type TranslationKey } from "./lib/i18n"
import type { PairingCardProblem, PairingCodeSurface } from "./lib/engine"

/** The card's content. JSON-serialisable: it crosses into the extension as data. */
export interface PairingCodeState {
  /** The six digits. Empty before the host has made one. */
  pin: string
  /** The line above the code, already translated. */
  title: string
  /** The line below it: where to type the code, or how pairing ended. */
  hint: string
  /** Which card this is, for the tint: the extension cannot translate, but it can colour. */
  tone: "waiting" | "ok" | "failed"
}

const TINT = { waiting: "#0A84FF", ok: "#30D158", failed: "#FF453A" } as const

/** The code at a readable size, between the lines that say what to do with it. */
function CodeView({ state, size }: { state: PairingCodeState, size: number }) {
  return (
    <VStack spacing={2} frame={{ maxWidth: "infinity" }}>
      <Text font="caption2" foregroundStyle="secondaryLabel">{state.title}</Text>
      {state.pin.length > 0
        ? <Text font={{ name: "Menlo", size }} foregroundStyle={TINT[state.tone]}>{state.pin}</Text>
        : null}
      <Text font="caption2" foregroundStyle="secondaryLabel">{state.hint}</Text>
    </VStack>
  )
}

/** One half of the code, or nothing when this pairing asks for no code at all. */
function Half({ state, from, size }: { state: PairingCodeState, from: number, size: number }) {
  if (state.pin.length === 0) return null
  return <Text font={{ name: "Menlo", size }}>{state.pin.slice(from)}</Text>
}

/**
 * The island's compact form has room for a few characters either side of the cutout, so the code goes
 * in as two halves and reads across it. That is what keeps the code visible while the person is in
 * Settings, without asking them to expand anything.
 */
const builder: LiveActivityUIBuilder<PairingCodeState> = state => (
  <LiveActivityUI
    content={<CodeView state={state} size={34} />}
    compactLeading={<Half state={state} from={0} size={15} />}
    compactTrailing={<Half state={state} from={3} size={15} />}
    minimal={state.pin.length > 0
      ? <Text font={{ name: "Menlo", size: 13 }}>{state.pin.slice(0, 3)}</Text>
      : <Image systemName="lock.shield.fill" font={13} foregroundStyle={TINT[state.tone]} />}>
    <LiveActivityUIExpandedCenter>
      <CodeView state={state} size={26} />
    </LiveActivityUIExpandedCenter>
  </LiveActivityUI>
)

const PAIRING_ACTIVITY = "SideInstallerPairing"

/** Registering is what lets the app start it and the extension draw it. */
export const PairingActivity = LiveActivity.register(PAIRING_ACTIVITY, builder)

// MARK: - the install card

export interface InstallCardState {
  name: string
  stage: string
  line: string
  percent: number
  tone: "running" | "done" | "failed"
  tint?: string
  icon?: string
}

const INSTALL_ACTIVITY = "SideInstallerInstall"
const INSTALL_CARD_KEY = "installCard.activityId"
const DISMISS_AFTER_S = { done: 0, failed: 60 } as const
const ALERT_HOLD_MS = 4000
const INSTALL_SYMBOL = { running: "arrow.down.app.fill", done: "checkmark.circle.fill", failed: "xmark.octagon.fill" } as const

function accentOf(state: InstallCardState): Color {
  if (state.tone === "done") return "systemGreen"
  if (state.tone === "failed") return "systemRed"
  return state.tint !== undefined && /^#[0-9A-F]{6}$/i.test(state.tint) ? state.tint as Color : "systemBlue"
}

function Percent({ state, size }: { state: InstallCardState, size: number }) {
  return (
    <Text font={size} fontWeight="semibold" fontDesign="rounded" monospacedDigit contentTransition="numericText" foregroundStyle={accentOf(state)} lineLimit={1} fixedSize>
      {`${state.percent}%`}
    </Text>
  )
}

function Bar({ state }: { state: InstallCardState }) {
  return <ProgressView value={state.percent} total={100} progressViewStyle="linear" tint={accentOf(state)} />
}

function AppGlyph({ state, size }: { state: InstallCardState, size: number }) {
  if (state.icon === undefined) {
    return <Image systemName={INSTALL_SYMBOL[state.tone]} font={size * 0.8} foregroundStyle={accentOf(state)} frame={{ width: size, height: size }} />
  }
  return <Image filePath={state.icon} resizable scaleToFill frame={{ width: size, height: size }} clipShape={{ type: "rect", cornerRadius: size * 0.225, style: "continuous" }} />
}

function Ring({ state, size }: { state: InstallCardState, size: number }) {
  return (
    <ZStack frame={{ width: size, height: size }}>
      <Gauge value={state.percent} min={0} max={100} label={<Text>{state.name}</Text>} gaugeStyle="accessoryCircularCapacity" labelsHidden tint={accentOf(state)} scaleEffect={size / 58} frame={{ width: size, height: size }} />
      {state.icon !== undefined
        ? <Image filePath={state.icon} resizable scaleToFill frame={{ width: size * 0.62, height: size * 0.62 }} clipShape="circle" />
        : null}
    </ZStack>
  )
}

function StatusLine({ state }: { state: InstallCardState }) {
  return (
    <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit lineLimit={1} truncationMode="middle">
      {state.line}
    </Text>
  )
}

export function InstallLockScreen({ state }: { state: InstallCardState }) {
  return (
    <VStack alignment="leading" spacing={8} padding={16}>
      <HStack alignment="firstTextBaseline" spacing={8}>
        <Image systemName={INSTALL_SYMBOL[state.tone]} font="subheadline" foregroundStyle={accentOf(state)} />
        <VStack alignment="leading" spacing={1}>
          <Text font="headline" lineLimit={1}>{state.name}</Text>
          <Text font="caption2" fontDesign="monospaced" fontWeight="medium" kerning={1.2} textCase="uppercase" foregroundStyle="tertiaryLabel" lineLimit={1}>{state.stage}</Text>
        </VStack>
        <Spacer />
        <Percent state={state} size={28} />
      </HStack>
      <Bar state={state} />
      <StatusLine state={state} />
    </VStack>
  )
}

const installBuilder: LiveActivityUIBuilder<InstallCardState> = state => (
  <LiveActivityUI
    keylineTint={accentOf(state)}
    content={<InstallLockScreen state={state} />}
    compactLeading={<Ring state={state} size={20} />}
    compactTrailing={<Percent state={state} size={14} />}
    minimal={<Ring state={state} size={20} />}>
    <LiveActivityUIExpandedLeading>
      <AppGlyph state={state} size={36} />
    </LiveActivityUIExpandedLeading>
    <LiveActivityUIExpandedTrailing>
      <Percent state={state} size={24} />
    </LiveActivityUIExpandedTrailing>
    <LiveActivityUIExpandedCenter>
      <VStack spacing={1}>
        <Text font="headline" lineLimit={1}>{state.name}</Text>
        <Text font="caption2" fontDesign="monospaced" fontWeight="medium" kerning={1.2} textCase="uppercase" foregroundStyle="secondaryLabel" lineLimit={1}>{state.stage}</Text>
      </VStack>
    </LiveActivityUIExpandedCenter>
    <LiveActivityUIExpandedBottom>
      <VStack alignment="leading" spacing={6} padding={{ horizontal: 4, top: 4 }}>
        <Bar state={state} />
        <StatusLine state={state} />
      </VStack>
    </LiveActivityUIExpandedBottom>
  </LiveActivityUI>
)

export const InstallActivity = LiveActivity.register(INSTALL_ACTIVITY, installBuilder)

export interface InstallCard {
  sweep(): void
  show(state: InstallCardState): void
  close(state: InstallCardState): Promise<void>
}

interface StartedActivity {
  id: string
  name: string
}

const STARTED_KEY = "liveActivity.started"
const IDLE_INSTALL_STATE: InstallCardState = { name: "", stage: "", line: "", percent: 0, tone: "done" }
const IDLE_PAIRING_STATE: PairingCodeState = { pin: "", title: "", hint: "", tone: "ok" }

function startedActivities(): StartedActivity[] {
  const saved = Storage.get<StartedActivity[]>(STARTED_KEY)
  return Array.isArray(saved) ? saved : []
}

function rememberActivity(id: string | undefined, name: string): void {
  if (id === undefined) return
  const list = startedActivities()
  if (list.some(entry => entry.id === id)) return
  Storage.set(STARTED_KEY, [...list, { id, name }])
}

function forgetActivity(id: string | undefined): void {
  if (id === undefined) return
  const list = startedActivities().filter(entry => entry.id !== id)
  if (list.length === 0) Storage.remove(STARTED_KEY)
  else Storage.set(STARTED_KEY, list)
}

async function endStarted(entry: StartedActivity): Promise<boolean> {
  try {
    const activity = await LiveActivity.from<InstallCardState | PairingCodeState>(entry.id, entry.name)
    if (activity === null) return true
    const state = entry.name === INSTALL_ACTIVITY ? IDLE_INSTALL_STATE : IDLE_PAIRING_STATE
    await activity.end(state, { dismissTimeInterval: 0 })
    return true
  } catch {
    return false
  }
}

async function endLeftoverActivities(): Promise<void> {
  const list = startedActivities()
  if (list.length === 0) return
  const kept: StartedActivity[] = []
  for (const entry of list) {
    if (!await endStarted(entry)) kept.push(entry)
  }
  if (kept.length === 0) Storage.remove(STARTED_KEY)
  else Storage.set(STARTED_KEY, kept)
}

async function endAllOurs(): Promise<void> {
  try {
    await LiveActivity.endAllActivities({ scope: "currentScript", dismissTimeInterval: 0 })
  } catch {
  }
  Storage.remove(STARTED_KEY)
  Storage.remove(INSTALL_CARD_KEY)
}

export function createInstallCard(): InstallCard {
  let activity: ReturnType<typeof InstallActivity> | null = null
  let refused = false
  let queue: Promise<void> = Promise.resolve()

  const enqueue = (work: () => Promise<void>): Promise<void> => {
    queue = queue.then(work).catch(() => { })
    return queue
  }

  const wait = (ms: number) => new Promise<void>(resolve => { setTimeout(() => resolve(), ms) })

  const open = async (state: InstallCardState) => {
    await endLeftoverActivities()
    if (!await LiveActivity.areActivitiesEnabled()) {
      refused = true
      return
    }
    const instance = InstallActivity()
    if (!await instance.start(state)) {
      refused = true
      return
    }
    activity = instance
    rememberActivity(instance.activityId, INSTALL_ACTIVITY)
  }

  return {
    sweep() {
      enqueue(async () => {
        await endLeftoverActivities()
        await endAllOurs()
      })
    },

    show(state) {
      enqueue(async () => {
        if (activity !== null) {
          await activity.update(state)
          return
        }
        if (refused) return
        try {
          await open(state)
        } catch {
          refused = true
        }
      })
    },

    close(state) {
      return enqueue(async () => {
        refused = false
        if (activity === null) return
        const instance = activity
        const id = instance.activityId
        activity = null
        if (state.tone !== "running") {
          try {
            await instance.update(state, { alert: { title: state.name, body: state.line } })
            await wait(ALERT_HOLD_MS)
          } catch {
          }
        }
        const dismissTimeInterval = state.tone === "failed" ? DISMISS_AFTER_S.failed : DISMISS_AFTER_S.done
        try {
          if (await instance.end(state, { dismissTimeInterval })) forgetActivity(id)
        } catch {
        }
      })
    },
  }
}

// MARK: - the app side

/**
 * How long the card offers the way back when nobody takes it. The original app holds its own card for
 * this long after pairing, which is the time someone still reading the prompt in Settings has to
 * notice it and tap it.
 */
const PAIRED_HOLD_MS = 15_000

/**
 * The surface `pairStep` draws on. It lives here because the registration above does, and because the
 * engine deliberately has no opinion about how a code is shown.
 *
 * Every call is best-effort: a device with Live Activities turned off still has to be able to pair,
 * and the step's log carries the code in any case.
 */
export function createPairingSurface(): PairingCodeSurface {
  let activity: ReturnType<typeof PairingActivity> | null = null
  let pin = ""
  // Away until the app says otherwise. The listener only reports changes, so an app that never
  // changed phase says nothing — and holding the card is the harmless way to be wrong about it.
  let inFront = false
  AppEvents.scenePhase.addListener(phase => { inFront = phase === "active" })

  /** Resolves once the app is back in front, or after `ms` — whichever comes first. */
  const backInFront = (ms: number): Promise<void> =>
    new Promise(resolve => {
      // Not `if (timer)`: the first handle this runtime hands out is 0.
      let timer: number | null = null
      const stop = () => {
        if (timer !== null) clearTimeout(timer)
        AppEvents.scenePhase.removeListener(listener)
        resolve()
      }
      const listener = (phase: ScenePhase) => { if (phase === "active") stop() }
      timer = setTimeout(stop, ms)
      AppEvents.scenePhase.addListener(listener)
    })

  const card = (
    title: TranslationKey, hint: TranslationKey, tone: PairingCodeState["tone"], params?: Record<string, string>,
  ): PairingCodeState => ({
    pin,
    title: t(title),
    hint: params === undefined ? t(hint) : t(hint, params),
    tone,
  })

  /**
   * Draws the card. `alert` is what opens the Dynamic Island on iPhone — the only way to draw
   * attention to a card the person is not looking at (elsewhere it drops it down as a banner).
   */
  const draw = async (state: PairingCodeState, alert?: { title: string, body: string }) => {
    if (activity === null) return
    try {
      await activity.update(state, alert === undefined ? undefined : { alert })
    } catch {
      // A card that will not update is never a reason to fail a pairing.
    }
  }

  return {
    async start(code): Promise<PairingCardProblem | null> {
      pin = code
      const title: TranslationKey = pin.length > 0 ? "activity.pair.title" : "activity.pair.pinless.title"
      try {
        await endLeftoverActivities()
        if (!await LiveActivity.areActivitiesEnabled()) return { key: "activity.pair.disabled" }
        const instance = PairingActivity()
        if (await instance.start(card(title, "activity.pair.where", "waiting"))) {
          activity = instance
          rememberActivity(instance.activityId, PAIRING_ACTIVITY)
          return null
        }
        return { key: "activity.pair.refused" }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        // ActivityKit will not start one from a backgrounded app, and this step runs while the app is
        // still in front — so that message means the person left before the card was up, and there is
        // no second chance at it.
        return {
          key: /foreground/i.test(message) ? "activity.pair.notForeground" : "activity.pair.refused",
          message,
        }
      }
    },

    async prompt(code) {
      if (code.length > 0) pin = code
      const haveCode = pin.length > 0
      await draw(
        card(
          haveCode ? "activity.pair.enter" : "activity.pair.pinless.title",
          haveCode ? "activity.pair.where" : "activity.pair.pinless.hint",
          "waiting",
        ),
        {
          title: t("activity.pair.alert.title"),
          body: t(haveCode ? "activity.pair.alert.body" : "activity.pair.pinless.alert"),
        },
      )
    },

    async finish(paired, device) {
      if (activity === null) return
      const instance = activity
      const id = instance.activityId
      const state = paired
        ? card("activity.pair.paired", "activity.pair.return", "ok")
        : card("activity.pair.failed", "activity.pair.retry", "failed")
      await draw(state, { title: state.title, body: state.hint })
      try {
        if (paired && !inFront) {
          await backInFront(PAIRED_HOLD_MS)
          await instance.end(state, { dismissTimeInterval: 0 })
        } else {
          await instance.end(state, { dismissTimeInterval: 60 })
        }
        forgetActivity(id)
      } catch {
      }
      activity = null
    },
  }
}
