import { Button, Circle, HStack, Image, Rectangle, Spacer, Text, VStack, ZStack, type Color, type ShapeStyle } from "scripting"
import { accentColor, paletteFor, solidColor } from "./accent"
import { t, type StringKey } from "./i18n"
import { AppIcon } from "./parts"
import { ActionButton, BRAND, Backdrop, GlassCard, SMOOTH } from "./theme"
import { isBusy, type Phase, type StepKey } from "./useDecrypt"

type StepState = "pending" | "active" | "done" | "failed"

export interface ActionSpec {
  key: string
  title: string
  systemImage: string
  kind: "primary" | "secondary"
  disabled?: boolean
  action: () => void
}

export interface DecryptViewProps {
  name: string
  facts: string
  size: string
  iconPath: string | null
  encrypted: boolean | null
  phase: Phase
  steps: StepKey[]
  reached: number
  fraction: number
  elapsed: number
  timed: boolean
  caption: string
  savedTo: string
  cancelling: boolean
  actions?: ActionSpec[]
  onCancel: () => void
  onAppear?: () => void
  onClose?: () => void
}

const RING_SIZE = 184
const RING_WIDTH = 7
const ICON_SIZE = 116

const STEP: Record<StepKey, { label: StringKey; icon: string }> = {
  unpack: { label: "step.unpack", icon: "archivebox.fill" },
  decrypt: { label: "step.decrypt", icon: "lock.open.fill" },
  detect: { label: "step.detect", icon: "magnifyingglass" },
  patch: { label: "step.patch", icon: "wrench.and.screwdriver.fill" },
  pack: { label: "step.pack", icon: "shippingbox.fill" },
}

const PHASE_KEY: Record<Exclude<Phase, "idle">, StringKey> = {
  prepare: "stage.prepare",
  unpack: "stage.unpack",
  decrypt: "stage.decrypt",
  detect: "stage.detect",
  patch: "stage.patch",
  pack: "stage.pack",
  done: "page.done",
  failed: "page.failed",
}

function stepState(index: number, reached: number, phase: Phase): StepState {
  if (phase === "done") return "done"
  if (phase === "idle" || phase === "prepare") return "pending"
  if (index < reached) return "done"
  if (index > reached) return "pending"
  return phase === "failed" ? "failed" : "active"
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

function statusText(phase: Phase, encrypted: boolean | null): string {
  if (phase !== "idle") return t(PHASE_KEY[phase])
  return encrypted === false ? t("page.noNeed") : t("page.ready")
}

function headline(phase: Phase, fraction: number, size: string): string {
  return phase === "idle" ? size : `${Math.round(fraction * 100)}%`
}

function statusColor(phase: Phase): ShapeStyle {
  if (phase === "failed") return "systemRed"
  if (phase === "done") return "systemGreen"
  return "secondaryLabel"
}

function Mark({ phase, encrypted }: { phase: Phase; encrypted: boolean | null }) {
  let fill: ShapeStyle | null = null
  let glyph = ""
  if (phase === "done") [fill, glyph] = ["systemGreen", "checkmark"]
  else if (phase === "failed") [fill, glyph] = ["systemRed", "exclamationmark"]
  else if (phase === "idle" && encrypted === true) [fill, glyph] = ["systemOrange", "lock.fill"]
  else if (phase === "idle" && encrypted === false) [fill, glyph] = ["systemGreen", "lock.open.fill"]
  if (fill === null) return null
  return (
    <ZStack frame={{ width: 40, height: 40 }} transition={Transition.scale().combined(Transition.opacity())}>
      <Circle fill="systemBackground" />
      <Circle fill={fill} frame={{ width: 32, height: 32 }} />
      <Image systemName={glyph} font="footnote" fontWeight="heavy" foregroundStyle="white" />
    </ZStack>
  )
}

function ProgressRing({ fraction, tint, phase, encrypted, iconPath }: {
  fraction: number
  tint: Color
  phase: Phase
  encrypted: boolean | null
  iconPath: string | null
}) {
  return (
    <ZStack
      frame={{ width: RING_SIZE, height: RING_SIZE }}
      overlay={{ alignment: "bottomTrailing", content: <Mark phase={phase} encrypted={encrypted} /> }}
    >
      <Circle stroke={{ shapeStyle: "quaternarySystemFill", strokeStyle: { lineWidth: RING_WIDTH } }} />
      <Circle
        trim={{ from: 0, to: Math.max(0.001, fraction) }}
        stroke={{ shapeStyle: phase === "failed" ? "systemRed" : tint, strokeStyle: { lineWidth: RING_WIDTH, lineCap: "round" } }}
        rotationEffect={-90}
        opacity={phase === "idle" ? 0 : 1}
        animation={{ animation: SMOOTH, value: fraction }}
      />
      <VStack shadow={{ color: "rgba(0,0,0,0.28)", radius: 20, y: 10 }}>
        <AppIcon path={iconPath} size={ICON_SIZE} />
      </VStack>
    </ZStack>
  )
}

function StepDot({ state, icon, tint }: { state: StepState; icon: string; tint: Color }) {
  const fill: ShapeStyle = state === "done" ? tint : state === "failed" ? "systemRed" : "tertiarySystemFill"
  const glyph = state === "done" ? "checkmark" : state === "failed" ? "xmark" : icon
  const glyphStyle: ShapeStyle = state === "done" || state === "failed" ? "white" : state === "active" ? tint : "tertiaryLabel"
  return (
    <ZStack frame={{ width: 40, height: 40 }} animation={{ animation: SMOOTH, value: state }}>
      <Circle fill={fill} />
      {state === "active" ? <Circle stroke={{ shapeStyle: tint, strokeStyle: { lineWidth: 2 } }} /> : null}
      <Image systemName={glyph} font="subheadline" fontWeight="bold" foregroundStyle={glyphStyle} contentTransition="symbolEffectReplace" />
    </ZStack>
  )
}

function StepTrack({ steps, reached, phase, tint }: { steps: StepKey[]; reached: number; phase: Phase; tint: Color }) {
  return (
    <HStack alignment="top" spacing={0}>
      {steps.map((stage, index) => {
        const state = stepState(index, reached, phase)
        return (
          <HStack key={stage} alignment="top" spacing={0} frame={{ maxWidth: index === 0 ? undefined : "infinity" }}>
            {index > 0 ? (
              <Rectangle
                fill={state === "pending" ? "tertiarySystemFill" : tint}
                frame={{ height: 2, maxWidth: "infinity" }}
                padding={{ top: 19, horizontal: 6 }}
                animation={{ animation: SMOOTH, value: state }}
              />
            ) : null}
            <VStack spacing={6} frame={{ width: 56 }}>
              <StepDot state={state} icon={STEP[stage].icon} tint={tint} />
              <Text font="caption" fontWeight="medium" foregroundStyle={state === "pending" ? "tertiaryLabel" : "secondaryLabel"}>
                {t(STEP[stage].label)}
              </Text>
            </VStack>
          </HStack>
        )
      })}
    </HStack>
  )
}

function Actions({ props, solid }: { props: DecryptViewProps; solid: Color }) {
  if (isBusy(props.phase)) {
    return (
      <ActionButton
        title={t("action.cancel")}
        systemImage="xmark"
        fill={null}
        foreground={props.cancelling ? "secondaryLabel" : "systemRed"}
        disabled={props.cancelling}
        busy={props.cancelling}
        action={props.onCancel}
      />
    )
  }
  const actions = props.actions ?? []
  if (actions.length === 0) return null
  return (
    <VStack spacing={12}>
      {actions.map(spec => (
        <ActionButton
          key={spec.key}
          title={spec.title}
          systemImage={spec.systemImage}
          fill={spec.kind === "primary" ? solid : null}
          foreground={spec.kind === "primary" ? "white" : "label"}
          disabled={spec.disabled}
          action={spec.action}
        />
      ))}
    </VStack>
  )
}

export function DecryptView(props: DecryptViewProps) {
  const { phase, fraction } = props
  const busy = isBusy(phase)
  const colors = paletteFor(props.iconPath)
  const tint = accentColor(colors, BRAND)
  const lead = headline(phase, fraction, props.size)

  return (
    <VStack
      spacing={0}
      padding={{ horizontal: 24, bottom: 12 }}
      background={<Backdrop iconPath={props.iconPath} colors={colors} />}
      onAppear={props.onAppear}
      interactiveDismissDisabled={busy}
      navigationBarBackButtonHidden={busy}
      toolbar={
        props.onClose
          ? { topBarLeading: <Button title={t("common.close")} systemImage="xmark" disabled={busy} action={props.onClose} /> }
          : undefined
      }
    >
      <Spacer minLength={8} />
      <ProgressRing fraction={fraction} tint={tint} phase={phase} encrypted={props.encrypted} iconPath={props.iconPath} />
      <VStack spacing={6} padding={{ top: 24 }}>
        <Text font="title" fontWeight="bold" lineLimit={2} multilineTextAlignment="center">
          {props.name}
        </Text>
        <Text font="subheadline" foregroundStyle="secondaryLabel" monospacedDigit>
          {props.facts}
        </Text>
      </VStack>
      <Spacer minLength={28} />
      <GlassCard>
        <HStack alignment="lastTextBaseline">
          <VStack alignment="leading" spacing={2}>
            <Text
              font="subheadline"
              fontWeight="semibold"
              foregroundStyle={statusColor(phase)}
              contentTransition="interpolate"
              animation={{ animation: SMOOTH, value: phase }}
            >
              {statusText(phase, props.encrypted)}
            </Text>
            <Text
              font={44}
              fontWeight="bold"
              fontDesign="rounded"
              monospacedDigit
              lineLimit={1}
              minScaleFactor={0.5}
              contentTransition="numericText"
              animation={{ animation: SMOOTH, value: lead }}
            >
              {lead}
            </Text>
          </VStack>
          <Spacer />
          <HStack spacing={4} opacity={props.timed ? 1 : 0} accessibilityHidden={!props.timed}>
            <Image systemName="timer" font="footnote" foregroundStyle="tertiaryLabel" />
            <Text
              font="subheadline"
              foregroundStyle="secondaryLabel"
              monospacedDigit
              contentTransition="numericText"
              animation={{ animation: SMOOTH, value: props.elapsed }}
            >
              {clock(props.elapsed)}
            </Text>
          </HStack>
        </HStack>
        <StepTrack steps={props.steps} reached={props.reached} phase={phase} tint={tint} />
        {phase === "done" ? (
          <HStack alignment="firstTextBaseline" spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }} transition={Transition.opacity()}>
            <Image systemName="folder.fill" font="footnote" foregroundStyle="secondaryLabel" />
            <Text font="footnote" foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle" textSelection>
              {t("page.savedTo", { path: props.savedTo })}
            </Text>
          </HStack>
        ) : (
          <Text
            font="footnote"
            foregroundStyle={phase === "failed" ? "systemRed" : "tertiaryLabel"}
            lineLimit={phase === "failed" ? 4 : 1}
            truncationMode="middle"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            transition={Transition.opacity()}
          >
            {props.caption}
          </Text>
        )}
      </GlassCard>
      <VStack padding={{ top: 20 }}>
        <Actions props={props} solid={solidColor(colors, BRAND)} />
      </VStack>
    </VStack>
  )
}
