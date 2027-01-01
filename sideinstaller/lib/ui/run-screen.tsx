import {
  Button, Capsule, HStack, Image, ProgressView, RoundedRectangle, Spacer, Text, VStack,
  useObservable, useRef, type Color, type SensoryFeedback, type VirtualNode,
} from "scripting"
import type { StepDefinition } from "../engine"
import { t } from "../i18n"
import { AppIcon, Caption, Hairline, usePalette } from "./design"
import { useTargetDeviceName } from "./device-link"
import { engine, useLiveTick, useProgressTick } from "./engine"
import { GlassButton, glassSurface } from "./glass"
import { CardHeader, ImportBody, SourceDraftBody } from "./install-panel"
import { ipaImporter, useIpaImporter } from "./ipa-importer"
import { runPresenter, useInstallDraft, useRunView, type InstallDraft } from "./run-presenter"
import { currentStepOf, installIdentity, runProgress, stageLabelOf, stoppedStepOf } from "./stage"

const MORPH = Animation.spring({ duration: 0.38, bounce: 0.08 })
const BAR_ANIM = Animation.spring({ duration: 0.36, bounce: 0.08 })
const BAR_TRANSITION = Transition.opacity().combined(Transition.move("bottom"))
const FADE = Transition.opacity()

function useFrozen<T>(active: boolean, value: T): T {
  const kept = useRef<T>(value)
  if (active) kept.current = value
  return kept.current
}

function StepRail({ steps, accent }: { steps: StepDefinition[], accent: Color }) {
  useLiveTick()
  return (
    <HStack spacing={6}>
      {steps.map(step => {
        const state = engine.stateOf(step.id)
        const done = state === "done"
        const active = state === "running"
        return (
          <VStack key={step.id} spacing={6} frame={{ maxWidth: "infinity" }}>
            <Capsule
              fill={done || active ? accent : "tertiarySystemFill"}
              frame={{ height: 4 }}
              opacity={done ? 0.55 : 1}
            />
            <Text
              font="caption2"
              fontWeight={active ? "semibold" : "regular"}
              foregroundStyle={active ? "label" : "tertiaryLabel"}
              lineLimit={1}
            >
              {stageLabelOf(step)}
            </Text>
          </VStack>
        )
      })}
    </HStack>
  )
}

function RunningBody() {
  useLiveTick()
  useProgressTick()
  const device = useTargetDeviceName()
  const who = installIdentity()
  const palette = usePalette(who.tint)
  const accent: Color = palette.fill === "label" ? "systemBlue" : palette.fill
  const steps = engine.steps
  const current = currentStepOf(steps)
  const live = engine.stateOf(current.id) === "running" ? engine.progressOf(current.id) : null
  const fraction = runProgress()
  const pairing = engine.stateOf("pair") === "running"
  const detail = live !== null ? t(live.key, live.params) : stageLabelOf(current)

  return (
    <VStack spacing={18} frame={{ maxWidth: "infinity" }}>
      <CardHeader
        title={who.name}
        subtitle={t("install.installingTo", { device })}
        iconURL={who.iconURL}
        iconFile={who.iconFile}
        archive={who.iconURL === undefined && (who.iconFile === undefined || who.iconFile === null)}
        trailing={{ symbol: "chevron.down", label: t("run.minimize"), action: () => runPresenter.minimize() }}
      />
      <VStack
        spacing={12}
        padding={16}
        frame={{ maxWidth: "infinity" }}
        background={<RoundedRectangle cornerRadius={20} style="continuous" fill="tertiarySystemFill" />}
      >
        <HStack alignment="firstTextBaseline" spacing={8}>
          <Text font="subheadline" fontWeight="medium" foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle">
            {detail}
          </Text>
          <Spacer minLength={4} />
          <Text font="title2" fontWeight="bold" monospacedDigit contentTransition="numericText">
            {`${Math.round(fraction * 100)}%`}
          </Text>
        </HStack>
        <ProgressView value={fraction} total={1} progressViewStyle="linear" tint={accent} />
      </VStack>
      <StepRail steps={steps} accent={accent} />
      {pairing
        ? (
          <VStack key="cancel-pair" spacing={0} transition={FADE}>
            <GlassButton title={t("button.cancel")} solid wide action={() => engine.cancelPairing()} />
          </VStack>
        )
        : null}
    </VStack>
  )
}

function CertificateRow({ trusted }: { trusted: boolean }) {
  useLiveTick()
  const busy = useObservable(false)
  const state = engine.certificatePushState
  return (
    <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {state === "sent"
        ? <Caption color="systemGreen">{t("install.certificate.sent")}</Caption>
        : busy.value === true
          ? (
            <HStack spacing={8} padding={{ vertical: 4 }}>
              <ProgressView controlSize="small" />
              <Text font="subheadline" foregroundStyle="secondaryLabel">{t("install.certificate.button")}</Text>
            </HStack>
          )
          : (
            <GlassButton
              title={t("install.certificate.button")}
              solid
              wide
              accent="systemBlue"
              action={() => {
                busy.setValue(true)
                void engine.pushCertificate().finally(() => busy.setValue(false))
              }}
            />
          )}
      {state === "failed"
        ? (
          <Text font="footnote" foregroundStyle="systemOrange" multilineTextAlignment="leading">
            {t(trusted ? "install.certificate.notAccepted" : "install.certificate.failed")}
          </Text>
        )
        : null}
    </VStack>
  )
}

function DoneBody({ active }: { active: boolean }) {
  useLiveTick()
  const who = installIdentity()
  const installed = engine.installedApp
  const liveName = installed?.name ?? who.name
  const liveSubtitle = installed !== null && installed.version.length > 0
    ? `${t("install.finished")} · ${installed.version}`
    : t("install.finished")
  const liveTrust = installed?.trust ?? "none"
  const liveHasCert = engine.certificatePush !== null
  const shown = useFrozen(active, {
    name: liveName,
    subtitle: liveSubtitle,
    iconURL: who.iconURL,
    iconFile: who.iconFile,
    trust: liveTrust,
    hasCert: liveHasCert,
  })
  const hasNotice = shown.trust !== "none" || shown.hasCert

  return (
    <VStack spacing={18} frame={{ maxWidth: "infinity" }}>
      <CardHeader
        title={shown.name}
        subtitle={shown.subtitle}
        subtitleColor="systemGreen"
        iconURL={shown.iconURL}
        iconFile={shown.iconFile}
        archive={shown.iconURL === undefined && (shown.iconFile === undefined || shown.iconFile === null)}
        statusBadge={{ symbol: "checkmark", tone: "systemGreen" }}
      />
      {hasNotice
        ? (
          <VStack
            alignment="leading"
            spacing={12}
            padding={14}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            background={<RoundedRectangle cornerRadius={18} style="continuous" fill="tertiarySystemFill" />}
          >
            {shown.trust !== "none"
              ? (
                <Text font="subheadline" foregroundStyle="secondaryLabel" multilineTextAlignment="leading">
                  {t(shown.trust === "developer" ? "install.trustDeveloper" : "install.trust", { name: shown.name })}
                </Text>
              )
              : null}
            {shown.trust !== "none" && shown.hasCert ? <Hairline /> : null}
            {shown.hasCert ? <CertificateRow trusted={shown.trust === "none"} /> : null}
          </VStack>
        )
        : null}
      <GlassButton title={t("button.done")} prominent solid wide accent="systemBlue" ink="white" action={() => runPresenter.close()} />
    </VStack>
  )
}

function FailedBody({ stopped }: { stopped: StepDefinition }) {
  useLiveTick()
  const who = installIdentity()
  const message = engine.detailOf(stopped.id)
  return (
    <VStack spacing={18} frame={{ maxWidth: "infinity" }}>
      <CardHeader
        title={who.name}
        subtitle={`${stageLabelOf(stopped)} · ${t("state.failed")}`}
        subtitleColor="systemRed"
        iconURL={who.iconURL}
        iconFile={who.iconFile}
        archive={who.iconURL === undefined && (who.iconFile === undefined || who.iconFile === null)}
        muted
        statusBadge={{ symbol: "exclamationmark", tone: "systemRed" }}
        trailing={{ symbol: "xmark", label: t("button.close"), action: () => runPresenter.close() }}
      />
      <HStack
        alignment="top"
        spacing={10}
        padding={14}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        background={<RoundedRectangle cornerRadius={18} style="continuous" fill="rgba(255,59,48,0.14)" />}
      >
        <Image systemName="exclamationmark.triangle.fill" font="subheadline" foregroundStyle="systemRed" padding={{ top: 1 }} />
        <Text font="subheadline" foregroundStyle="label" multilineTextAlignment="leading" lineLimit={6}>
          {message.length > 0 ? message : t("state.failed")}
        </Text>
      </HStack>
      <HStack spacing={10}>
        <GlassButton title={t("button.close")} solid wide action={() => runPresenter.close()} />
        <GlassButton title={t("home.retry")} locked={engine.installBlocked} prominent solid wide accent="systemRed" ink="white" action={() => runPresenter.start()} />
      </HStack>
    </VStack>
  )
}

interface CardFrame {
  kind: "import" | "draft" | "done" | "failed" | "running"
  layoutKey: string
  draft: InstallDraft | null
  stopped: StepDefinition | null
}

function resolveCardFrame(draft: InstallDraft | null): CardFrame {
  const steps = engine.steps
  const stopped = stoppedStepOf(steps)
  const finished = steps.length > 0 && engine.doneCount === steps.length
  const importing = ipaImporter.isPanelOpen
  const customExpanded = engine.customBundleId !== null
  const customCert = engine.activeCustomCertificate !== null

  if (importing) {
    const sub = ipaImporter.download !== null
      ? "dl"
      : ipaImporter.failure !== null
        ? "err"
        : ipaImporter.ready === null
          ? "loading"
          : `ready:${customExpanded}|${customCert}`
    return { kind: "import", layoutKey: `import:${sub}`, draft: null, stopped: null }
  }
  if (draft !== null) {
    return {
      kind: "draft",
      layoutKey: `draft:${draft.app.id}|${draft.initial.version}|${customExpanded}|${customCert}`,
      draft,
      stopped: null,
    }
  }
  if (finished) {
    const trust = engine.installedApp?.trust ?? "none"
    const hasCert = engine.certificatePush !== null
    return {
      kind: "done",
      layoutKey: `done:${trust !== "none"}|${hasCert}|${engine.certificatePushState}`,
      draft: null,
      stopped: null,
    }
  }
  if (stopped !== null) {
    return { kind: "failed", layoutKey: `failed:${stopped.id}`, draft: null, stopped }
  }
  const pairing = engine.stateOf("pair") === "running"
  return { kind: "running", layoutKey: `running:${pairing}`, draft: null, stopped: null }
}

function cardBodyOf(frame: CardFrame, active: boolean): VirtualNode {
  switch (frame.kind) {
    case "import":
      return <VStack key="import" spacing={0} transition={FADE}><ImportBody active={active} /></VStack>
    case "draft":
      return (
        <VStack
          key={`draft:${frame.draft!.app.id}|${frame.draft!.initial.downloadURL}|${frame.draft!.initial.version}`}
          spacing={0}
          transition={FADE}
        >
          <SourceDraftBody draft={frame.draft!} />
        </VStack>
      )
    case "done":
      return <VStack key="done" spacing={0} transition={FADE}><DoneBody active={active} /></VStack>
    case "failed":
      return <VStack key={`failed:${frame.stopped!.id}`} spacing={0} transition={FADE}><FailedBody stopped={frame.stopped!} /></VStack>
    case "running":
      return <VStack key="running" spacing={0} transition={FADE}><RunningBody /></VStack>
  }
}

function outcomeFeedback(kind: CardFrame["kind"]): SensoryFeedback {
  if (kind === "done") return "success"
  if (kind === "failed") return "error"
  return "start"
}

export function RunScreen({ active = true }: { active?: boolean }) {
  useLiveTick()
  useIpaImporter()
  const draft = useInstallDraft()
  const frame = useFrozen(active, resolveCardFrame(draft))
  const feedbackTrigger = frame.kind === "done" || frame.kind === "failed" || frame.kind === "running"
    ? frame.kind
    : "idle"

  return (
    <VStack
      spacing={0}
      padding={{ horizontal: 12, bottom: 10 }}
      frame={{ maxWidth: "infinity" }}
      sensoryFeedback={{ trigger: feedbackTrigger, feedback: outcomeFeedback(frame.kind) }}
      animation={{ animation: MORPH, value: frame.layoutKey }}
    >
      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", alignment: "top" }}
        clipShape={{ type: "rect", cornerRadius: 36, style: "continuous" }}
        {...glassSurface({ cornerRadius: 36 }, { fallbackFill: "secondarySystemGroupedBackground", strokeOpacity: 0.35 })}
      >
        <VStack spacing={0} padding={20} frame={{ maxWidth: "infinity" }}>
          {cardBodyOf(frame, active)}
        </VStack>
      </VStack>
    </VStack>
  )
}

export function RunBar() {
  useLiveTick()
  const minimized = useRunView() === "minimized"
  return (
    <VStack spacing={0} frame={{ maxWidth: "infinity" }} animation={{ animation: BAR_ANIM, value: minimized }}>
      {minimized
        ? (
          <HStack key="run-bar" padding={{ horizontal: 18, bottom: 8 }} transition={BAR_TRANSITION}>
            <Button action={() => runPresenter.open()} buttonStyle="plain">
              <RunBarBody />
            </Button>
          </HStack>
        )
        : null}
    </VStack>
  )
}

function RunBarBody() {
  useLiveTick()
  useProgressTick()
  const who = installIdentity()
  const steps = engine.steps
  const fraction = runProgress()
  const stopped = stoppedStepOf(steps)
  return (
    <HStack
      spacing={12}
      padding={{ horizontal: 14, vertical: 10 }}
      frame={{ maxWidth: "infinity" }}
      contentShape="capsule"
      {...glassSurface("capsule", { interactive: true })}
    >
      <AppIcon url={who.iconURL} file={who.iconFile} name={who.name} size={32} saturation={stopped !== null ? 0 : 1} />
      <VStack alignment="leading" spacing={1}>
        <Text font="subheadline" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{who.name}</Text>
        <Caption color={stopped !== null ? "systemRed" : "tertiaryLabel"}>
          {stopped !== null ? t("state.failed") : stageLabelOf(currentStepOf(steps))}
        </Caption>
      </VStack>
      <Spacer />
      <Text
        font="subheadline"
        fontWeight="semibold"
        monospacedDigit
        foregroundStyle={stopped !== null ? "systemRed" : "label"}
        contentTransition="numericText"
      >
        {`${Math.round(fraction * 100)}%`}
      </Text>
    </HStack>
  )
}
