import { Button, Circle, GeometryReader, HStack, Image, Rectangle, ScrollView, Spacer, Text, VStack, ZStack, type Color, type ShapeStyle, type VirtualNode } from "scripting"
import { accentColor, paletteFor, solidColor } from "./accent"
import { t, type StringKey } from "./i18n"
import { IS_MAC } from "./platform"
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
  tag?: string
  encrypted: boolean | null
  phase: Phase
  steps: StepKey[]
  reached: number
  fraction: number
  elapsed: number
  timed: boolean
  caption: string
  savedTo: string
  savedToShort?: string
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

function estimatedTextWidth(text: string): number {
  let width = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code > 0x7f) width += 10
    else if (char === " ") width += 2.6
    else if ("/.,:;|!'`-".includes(char)) width += 2.9
    else if (char >= "A" && char <= "Z") width += 6.5
    else if (char >= "0" && char <= "9") width += 5.6
    else width += 5.4
  }
  return width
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

function Mark({ phase, encrypted, size = 40 }: { phase: Phase; encrypted: boolean | null; size?: number }) {
  let fill: ShapeStyle | null = null
  let glyph = ""
  if (phase === "done") [fill, glyph] = ["systemGreen", "checkmark"]
  else if (phase === "failed") [fill, glyph] = ["systemRed", "exclamationmark"]
  else if (phase === "idle" && encrypted === true) [fill, glyph] = ["systemOrange", "lock.fill"]
  else if (phase === "idle" && encrypted === false) [fill, glyph] = ["systemGreen", "lock.open.fill"]
  if (fill === null) return null
  return (
    <ZStack frame={{ width: size, height: size }} transition={Transition.scale().combined(Transition.opacity())}>
      <Circle fill="systemBackground" />
      <Circle fill={fill} frame={{ width: size * 0.8, height: size * 0.8 }} />
      <Image systemName={glyph} font={size >= 36 ? "footnote" : "caption2"} fontWeight="heavy" foregroundStyle="white" />
    </ZStack>
  )
}

function ProgressRing({ fraction, tint, phase, encrypted, iconPath, tag, size = RING_SIZE }: {
  fraction: number
  tint: Color
  phase: Phase
  encrypted: boolean | null
  iconPath: string | null
  tag?: string
  size?: number
}) {
  const stroke = Math.max(5, size * (RING_WIDTH / RING_SIZE))
  const icon = Math.round(size * (ICON_SIZE / RING_SIZE))
  return (
    <ZStack
      frame={{ width: size, height: size }}
      overlay={{ alignment: "bottomTrailing", content: <Mark phase={phase} encrypted={encrypted} size={Math.max(26, Math.round(size * (40 / RING_SIZE)))} /> }}
    >
      <Circle stroke={{ shapeStyle: "quaternarySystemFill", strokeStyle: { lineWidth: stroke } }} />
      <Circle
        trim={{ from: 0, to: Math.max(0.001, fraction) }}
        stroke={{ shapeStyle: phase === "failed" ? "systemRed" : tint, strokeStyle: { lineWidth: stroke, lineCap: "round" } }}
        rotationEffect={-90}
        opacity={phase === "idle" ? 0 : 1}
        animation={{ animation: SMOOTH, value: fraction }}
      />
      <VStack shadow={{ color: "rgba(0,0,0,0.28)", radius: 20, y: 10 }}>
        <AppIcon path={iconPath} size={icon} tag={tag} />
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

function progressPanel(props: DecryptViewProps, phase: Phase, lead: string, tint: Color, savedTo = props.savedTo): VirtualNode[] {
  return [
    <HStack key="headline" alignment="lastTextBaseline">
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
    </HStack>,
    <StepTrack key="steps" steps={props.steps} reached={props.reached} phase={phase} tint={tint} />,
    phase === "done" ? (
      <HStack key="saved" alignment="firstTextBaseline" spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }} transition={Transition.opacity()}>
        <Image systemName="folder.fill" font="footnote" foregroundStyle="secondaryLabel" />
        <Text font="footnote" foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle" textSelection>
          {t("page.savedTo", { path: savedTo })}
        </Text>
      </HStack>
    ) : (
      <Text
        key="caption"
        font="footnote"
        foregroundStyle={phase === "failed" ? "systemRed" : "tertiaryLabel"}
        lineLimit={phase === "failed" ? 4 : 1}
        truncationMode="middle"
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        transition={Transition.opacity()}
      >
        {props.caption}
      </Text>
    ),
  ]
}

function PhoneDecryptView(props: DecryptViewProps) {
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
      <ProgressRing fraction={fraction} tint={tint} phase={phase} encrypted={props.encrypted} iconPath={props.iconPath} tag={props.tag} />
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
        {progressPanel(props, phase, lead, tint)}
      </GlassCard>
      <VStack padding={{ top: 20 }}>
        <Actions props={props} solid={solidColor(colors, BRAND)} />
      </VStack>
    </VStack>
  )
}

function MacDecryptView(props: DecryptViewProps) {
  const { phase, fraction } = props
  const busy = isBusy(phase)
  const colors = paletteFor(props.iconPath)
  const tint = accentColor(colors, BRAND)
  const lead = headline(phase, fraction, props.size)

  return (
    <VStack
      spacing={0}
      background={<Backdrop iconPath={props.iconPath} colors={colors} />}
      onAppear={props.onAppear}
      interactiveDismissDisabled={busy}
      navigationBarBackButtonHidden={busy}
      toolbar={
        props.onClose
          ? { topBarLeading: <Button title={t("common.close")} systemImage="xmark" disabled={busy} action={props.onClose} /> }
          : undefined
      }
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
    >
      <GeometryReader>
        {(proxy) => {
          const width = proxy.size.width
          const height = proxy.size.height
          const wide = width >= 620
          const leftWidth = Math.min(340, Math.max(260, Math.round(width * 0.34)))
          const horizontal = wide ? 28 : Math.min(24, Math.max(12, Math.round(width * 0.06)))
          const cardWidth = wide
            ? Math.min(480, Math.max(0, width - leftWidth)) - 8 - horizontal
            : Math.max(0, width - 2 * horizontal)
          const savedTextWidth = Math.max(0, cardWidth - (wide ? 40 : 32) - 20)
          const savedFull = props.savedTo
          const savedShort = props.savedToShort ?? savedFull
          const savedFullLabel = t("page.savedTo", { path: savedFull })
          const savedTo = savedShort !== savedFull && estimatedTextWidth(savedFullLabel) + 10 > savedTextWidth
            ? savedShort
            : savedFull
          const ringSize = wide
            ? Math.round(Math.min(196, Math.max(112, Math.min(height * 0.34, width * 0.26))))
            : Math.round(Math.min(RING_SIZE, Math.max(96, Math.min(width * 0.42, height * 0.36))))
          const identityAlignment: "leading" | "center" = wide ? "leading" : "center"

          const ring = (
            <ProgressRing fraction={fraction} tint={tint} phase={phase} encrypted={props.encrypted} iconPath={props.iconPath} tag={props.tag} size={ringSize} />
          )
          const identity = (
            <VStack spacing={6} padding={{ top: wide ? 0 : 12 }}>
              <Text font={wide ? "title" : "title2"} fontWeight="bold" lineLimit={2} multilineTextAlignment={identityAlignment}>
                {props.name}
              </Text>
              <Text font="subheadline" foregroundStyle="secondaryLabel" monospacedDigit>
                {props.facts}
              </Text>
            </VStack>
          )
          const card = (
            <GlassCard spacing={wide ? 16 : 12} padding={wide ? 20 : 16}>
              {progressPanel(props, phase, lead, tint, savedTo)}
            </GlassCard>
          )
          const buttons = (
            <VStack padding={{ top: wide ? 0 : 16 }}>
              <Actions props={props} solid={solidColor(colors, BRAND)} />
            </VStack>
          )

          if (wide) {
            return (
              <HStack spacing={0} alignment="top" frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
                <VStack spacing={14} padding={{ leading: horizontal, trailing: 16, vertical: 20 }} frame={{ width: leftWidth }}>
                  {ring}
                  {identity}
                </VStack>
                <ScrollView>
                  <VStack spacing={16} padding={{ leading: 8, trailing: horizontal, vertical: 20 }} frame={{ maxWidth: 480, alignment: "leading" }}>
                    {card}
                    {buttons}
                  </VStack>
                </ScrollView>
              </HStack>
            )
          }

          return (
            <ScrollView>
              <VStack spacing={0} padding={{ horizontal, vertical: 14 }} frame={{ maxWidth: "infinity", minHeight: height }}>
                <Spacer minLength={4} />
                {ring}
                {identity}
                <VStack padding={{ top: 18 }} frame={{ maxWidth: "infinity" }}>
                  {card}
                </VStack>
                {buttons}
                <Spacer minLength={10} />
              </VStack>
            </ScrollView>
          )
        }}
      </GeometryReader>
    </VStack>
  )
}

export function DecryptView(props: DecryptViewProps) {
  return IS_MAC ? <MacDecryptView {...props} /> : <PhoneDecryptView {...props} />
}
