import { ScrollView, Spacer, Text, VStack, useObservable } from "scripting"
import { t } from "../i18n"
import { AppIcon, Caption, Hairline, MARGIN, NumberedSteps, WideButton, usePalette } from "./design"
import { engine, milestoneDismissed, useLiveTick } from "./engine"
import { installIdentity } from "./stage"

export type Milestone = "installed" | "pairing"

export function milestoneNow(): Milestone | null {
  const steps = engine.steps
  const allDone = steps.length > 0 && engine.doneCount === steps.length
  if (allDone && engine.installedApp !== null && !milestoneDismissed("installed")) return "installed"
  if (engine.stateOf("pair") === "running" && !milestoneDismissed("pairing")) return "pairing"
  return null
}

function PairingSheet() {
  useLiveTick()
  const code = engine.pairingCode
  return (
    <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN, top: 32, bottom: 24 }} presentationDetents={["medium", "large"]} presentationDragIndicator="visible">
      <Caption>{t("step.pair.title")}</Caption>
      {code !== null
        ? (
          <VStack alignment="leading" spacing={6} padding={{ top: 12, bottom: 20 }}>
            <Text font={56} fontDesign="monospaced" fontWeight="semibold" kerning={6} monospacedDigit>{code}</Text>
            <Text font="footnote" foregroundStyle="secondaryLabel">{t("activity.pair.alert.body")}</Text>
          </VStack>
        )
        : <VStack padding={{ top: 12 }} />}
      <Hairline />
      <VStack alignment="leading" padding={{ top: 18 }}>
        <NumberedSteps text={t("step.pair.cardSteps")} />
      </VStack>
      <Spacer />
    </VStack>
  )
}

export function CertificateBlock({ trusted, compact = false }: { trusted: boolean, compact?: boolean }) {
  useLiveTick()
  const busy = useObservable(false)
  const neutral = usePalette(undefined)
  const state = engine.certificatePushState
  return (
    <VStack alignment="leading" spacing={8} padding={{ top: compact ? 0 : 20 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {compact ? null : <Hairline />}
      <Text font="headline" padding={{ top: compact ? 0 : 12 }}>{t("install.certificate.title")}</Text>
      {trusted
        ? null
        : <Text font="footnote" foregroundStyle="secondaryLabel" multilineTextAlignment="leading">{t("install.certificate.body")}</Text>}
      {state === "sent"
        ? <Caption color="systemGreen">{t("install.certificate.sent")}</Caption>
        : (
          <VStack alignment="leading" spacing={8} padding={{ top: 4 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <WideButton
              title={t("install.certificate.button")}
              palette={neutral}
              disabled={busy.value === true}
              action={() => {
                busy.setValue(true)
                void engine.pushCertificate().finally(() => busy.setValue(false))
              }}
            />
            {state === "failed" ? <Text font="footnote" foregroundStyle="systemOrange">{t(trusted ? "install.certificate.notAccepted" : "install.certificate.failed")}</Text> : null}
          </VStack>
        )}
    </VStack>
  )
}

function FinishedSheet({ onClose }: { onClose: () => void }) {
  useLiveTick()
  const installed = engine.installedApp
  const who = installIdentity()
  const neutral = usePalette(undefined)
  if (installed === null) return <VStack />
  return (
    <ScrollView presentationDetents={["medium", "large"]} presentationDragIndicator="visible">
      <VStack spacing={0} padding={{ horizontal: MARGIN, top: 36, bottom: 24 }}>
        <AppIcon url={who.iconURL} file={who.iconFile} name={installed.name} size={96} />
        <Caption>{t("install.finished")}</Caption>
        <Text font={26} fontWeight="bold" kerning={-0.6} padding={{ top: 6 }}>{installed.name}</Text>
        <Caption>{installed.version}</Caption>
        {installed.trust === "none"
          ? null
          : (
            <Text font="subheadline" foregroundStyle="secondaryLabel" multilineTextAlignment="center" padding={{ top: 16 }}>
              {t(installed.trust === "developer" ? "install.trustDeveloper" : "install.trust", { name: installed.name })}
            </Text>
          )}
        {engine.certificatePush === null ? null : <CertificateBlock trusted={installed.trust === "none"} />}
        <VStack padding={{ top: 24 }} frame={{ maxWidth: "infinity" }}>
          <WideButton title={t("button.done")} palette={neutral} action={onClose} />
        </VStack>
      </VStack>
    </ScrollView>
  )
}

export function MilestoneSheet({ milestone, onClose }: { milestone: Milestone | null, onClose: () => void }) {
  if (milestone === "installed") return <FinishedSheet onClose={onClose} />
  if (milestone === "pairing") return <PairingSheet />
  return <VStack />
}
