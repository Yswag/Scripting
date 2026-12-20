import {
  Button, HStack, Image, NavigationLink, Rectangle, ScrollView, Spacer, Text, VStack, useEffect, useObservable,
} from "scripting"
import { t, type TranslationKey } from "../i18n"
import {
  APP_GROUPS_CAPABILITY, CAPABILITY_GROUPS, allCapabilityIds, appDisplayName, capabilitiesIn, capabilityName,
  initialCapabilitySelection, remoteEnabledCapabilityIds, recommendedCapabilityIds,
  type AppIdentifier, type Capability, type CapabilityGroup, type CapabilityOutcome, type EntitlementReport,
} from "../entitlements"
import type { StepError } from "../engine"
import { Caption, EmptyState, FADE, Hairline, MARGIN, RISE, SETTLE, SkeletonRows, WideButton, type Palette } from "./design"
import { entitlements, useEntitlements } from "./entitlement-manager"

const NEUTRAL: Palette = { fill: "label", onFill: "systemBackground", text: "label" }

const GROUP_TITLE: Record<CapabilityGroup, TranslationKey> = {
  memory: "entitlements.group.memory",
  other: "entitlements.group.other",
}

function Failure({ failure }: { failure: StepError | null }) {
  if (failure === null) return null
  return (
    <Button action={() => entitlements.closeFailure()} buttonStyle="plain" transition={FADE}>
      <Text font="footnote" foregroundStyle="systemRed" multilineTextAlignment="leading" padding={{ top: 14 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        {t(failure.key, failure.params)}
      </Text>
    </Button>
  )
}

function AppRow({ app, outcomes }: { app: AppIdentifier, outcomes: CapabilityOutcome[] | undefined }) {
  const granted = outcomes?.filter(outcome => outcome.ok).length ?? 0
  const remote = remoteEnabledCapabilityIds(app.features).size
  return (
    <HStack spacing={14} padding={{ vertical: 16 }} contentShape="rect">
      <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="body" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{appDisplayName(app)}</Text>
        <Caption verbatim>{app.identifier}</Caption>
        {remote > 0 ? <Caption color="systemGreen">{t("entitlements.remoteEnabled", { count: remote })}</Caption> : null}
        {outcomes !== undefined
          ? <Caption color={granted > 0 ? "systemGreen" : "systemOrange"}>{t("entitlements.lastRun", { count: granted, total: outcomes.length })}</Caption>
          : null}
      </VStack>
      <Image systemName="chevron.right" font="footnote" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
    </HStack>
  )
}

export function EntitlementsPage() {
  useEntitlements()
  const manager = entitlements
  const apps = manager.apps
  const team = manager.team
  const phase = `${manager.loaded}|${manager.working}|${apps.length}|${manager.failure !== null}`

  useEffect(() => {
    manager.autoLoad()
  }, [])

  return (
    <ScrollView navigationTitle="" navigationBarTitleDisplayMode="inline">
      <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN, bottom: 40 }} animation={{ animation: SETTLE, value: phase }}>
        <Caption>{t("tool.entitlements")}</Caption>
        <Text font={42} fontWeight="bold" kerning={-1.2} lineLimit={1} minScaleFactor={0.6} contentTransition="numericText" padding={{ top: 10 }}>
          {manager.loaded ? t("tool.status.appIds", { count: apps.length }) : t("tool.entitlements")}
        </Text>
        <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1} padding={{ top: 4, bottom: 22 }}>
          {team !== null ? t("entitlements.team", { name: team.name, teamId: team.teamId }) : manager.working ? " " : t("tool.status.notLoaded")}
        </Text>
        <WideButton
          title={manager.working
            ? manager.signedIn ? t("entitlements.refreshing") : t("entitlements.signingIn")
            : manager.loaded ? t("entitlements.refresh") : t("entitlements.load")}
          palette={NEUTRAL}
          busy={manager.working}
          disabled={manager.busy}
          action={() => { void manager.load() }}
        />
        <Failure failure={manager.failure} />
        {apps.length === 0 && manager.working
          ? <VStack key="loading" padding={{ top: 28 }} transition={FADE}><SkeletonRows /></VStack>
          : apps.length > 0
          ? (
            <VStack key="list" spacing={0} padding={{ top: 28 }} transition={RISE}>
              <Hairline />
              {apps.map((app, index) => (
                <VStack key={app.appIdId} spacing={0}>
                  {index > 0 ? <Hairline /> : null}
                  <NavigationLink destination={<EntitlementPicker app={app} />}>
                    <AppRow app={app} outcomes={manager.outcomes[app.appIdId]} />
                  </NavigationLink>
                </VStack>
              ))}
              <Hairline />
            </VStack>
          )
          : manager.loaded && !manager.working
            ? <VStack key="empty" transition={RISE}><EmptyState systemImage="questionmark.app.dashed" title={t("entitlements.empty.title")} /></VStack>
            : null}
      </VStack>
    </ScrollView>
  )
}

function CapabilityRow({ capability, selected, remoteEnabled, outcome, disabled, onToggle }: {
  capability: Capability
  selected: boolean
  remoteEnabled: boolean
  outcome: CapabilityOutcome | undefined
  disabled: boolean
  onToggle: () => void
}) {
  return (
    <Button action={onToggle} buttonStyle="plain" disabled={disabled}>
      <HStack spacing={14} padding={{ vertical: 14 }} contentShape="rect">
        <Image
          systemName={selected ? "checkmark.circle.fill" : "circle"}
          font="title3"
          foregroundStyle={selected ? "label" : "tertiaryLabel"}
        />
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="body" foregroundStyle="label" multilineTextAlignment="leading">{capability.name}</Text>
          <Caption verbatim>{capability.id}</Caption>
        </VStack>
        {remoteEnabled ? <Image systemName="checkmark.seal" foregroundStyle="systemGreen" /> : null}
        {outcome !== undefined
          ? <Image systemName={outcome.ok ? "checkmark.seal.fill" : "xmark.circle.fill"} foregroundStyle={outcome.ok ? "systemGreen" : "systemOrange"} />
          : null}
      </HStack>
    </Button>
  )
}

function Preset({ title, action }: { title: string, action: () => void }) {
  return (
    <Button action={action} buttonStyle="plain">
      <Text font="footnote" fontWeight="semibold" foregroundStyle="label" padding={{ horizontal: 12, vertical: 7 }} background={<Rectangle fill="tertiarySystemFill" clipShape="capsule" />}>
        {title}
      </Text>
    </Button>
  )
}

function Report({ report }: { report: EntitlementReport }) {
  const granted = report.outcomes.filter(outcome => outcome.ok)
  const refused = report.outcomes.filter(outcome => !outcome.ok)
  const appGroups = report.outcomes.some(outcome => outcome.capability === APP_GROUPS_CAPABILITY)
  return (
    <VStack alignment="leading" spacing={8} padding={{ top: 20 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <Hairline />
      <HStack padding={{ top: 8 }}>
        <Caption color={granted.length > 0 ? "systemGreen" : "systemOrange"}>
          {t("entitlements.enabled", { count: granted.length, total: report.outcomes.length })}
        </Caption>
        <Spacer />
        <Button action={() => entitlements.closeReport()} buttonStyle="plain">
          <Image systemName="xmark" font="footnote" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
        </Button>
      </HStack>
      {granted.length > 0 ? <Text font="footnote" foregroundStyle="secondaryLabel" multilineTextAlignment="leading">{t("entitlements.results.reinstall")}</Text> : null}
      {appGroups ? <Text font="footnote" foregroundStyle="secondaryLabel" multilineTextAlignment="leading">{t("entitlements.results.appGroups")}</Text> : null}
      {refused.map(outcome => (
        <VStack key={outcome.capability} alignment="leading" spacing={2}>
          <Text font="footnote" fontWeight="semibold" multilineTextAlignment="leading">{capabilityName(outcome.capability)}</Text>
          <Text font="footnote" foregroundStyle="secondaryLabel" multilineTextAlignment="leading">{outcome.error}</Text>
        </VStack>
      ))}
    </VStack>
  )
}

function EntitlementPicker({ app }: { app: AppIdentifier }) {
  useEntitlements()
  const manager = entitlements
  const selected = useObservable<Set<string>>(initialCapabilitySelection(app.features))
  const picked = selected.value ?? new Set<string>()
  const outcomes = manager.outcomes[app.appIdId]
  const applying = manager.applyingId === app.appIdId
  const remoteEnabled = remoteEnabledCapabilityIds(app.features)
  const report = manager.report()

  const toggle = (id: string) => {
    const next = new Set(picked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selected.setValue(next)
  }

  return (
    <ScrollView
      navigationTitle=""
      navigationBarTitleDisplayMode="inline"
      safeAreaInset={{
        bottom: {
          content: (
            <VStack spacing={10} padding={{ horizontal: MARGIN, top: 12, bottom: 12 }} background={<Rectangle fill="systemBackground" ignoresSafeArea />}>
              <Text font="caption" foregroundStyle="secondaryLabel" multilineTextAlignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
                {t("entitlements.apply.note")}
              </Text>
              <WideButton
                title={applying ? t("entitlements.applying") : t("entitlements.apply", { count: picked.size })}
                palette={NEUTRAL}
                busy={applying}
                disabled={picked.size === 0 || manager.busy}
                action={() => { void manager.enable(Array.from(picked), app) }}
              />
            </VStack>
          ),
        },
      }}
    >
      <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN, bottom: 24 }}>
        <Caption verbatim>{app.identifier}</Caption>
        <Text font={34} fontWeight="bold" kerning={-1} lineLimit={2} padding={{ top: 8, bottom: 16 }}>{appDisplayName(app)}</Text>
        <HStack spacing={8}>
          <Preset title={t("entitlements.recommended")} action={() => selected.setValue(recommendedCapabilityIds())} />
          <Preset title={t("entitlements.selectAll")} action={() => selected.setValue(allCapabilityIds())} />
          <Preset title={t("entitlements.none")} action={() => selected.setValue(new Set<string>())} />
        </HStack>
        {report !== null && report.app.appIdId === app.appIdId ? <Report report={report} /> : null}
        <Failure failure={manager.failure} />
        {CAPABILITY_GROUPS.map(group => (
          <VStack key={group} alignment="leading" spacing={0} padding={{ top: 28 }}>
            <HStack spacing={8} padding={{ bottom: 8 }}>
              <Caption color="secondaryLabel">{t(GROUP_TITLE[group])}</Caption>
              {group === "other" ? <Caption>{t("entitlements.beta")}</Caption> : null}
            </HStack>
            <Hairline />
            {capabilitiesIn(group).map((capability, index) => (
              <VStack key={capability.id} spacing={0}>
                {index > 0 ? <Hairline /> : null}
                <CapabilityRow
                  capability={capability}
                  selected={picked.has(capability.id)}
                  remoteEnabled={remoteEnabled.has(capability.id)}
                  outcome={outcomes?.find(outcome => outcome.capability === capability.id)}
                  disabled={manager.busy}
                  onToggle={() => toggle(capability.id)}
                />
              </VStack>
            ))}
            <Hairline />
          </VStack>
        ))}
      </VStack>
    </ScrollView>
  )
}
