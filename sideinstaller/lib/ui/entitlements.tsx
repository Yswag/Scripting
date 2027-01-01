import {
  Button, Capsule, HStack, Image, List, Menu, NavigationLink, ProgressView, Section, Text, Toolbar, ToolbarItem, VStack,
  useEffect, useObservable,
} from "scripting"
import { t, type TranslationKey } from "../i18n"
import {
  APP_GROUPS_CAPABILITY, CAPABILITY_GROUPS, allCapabilityIds, appDisplayName, capabilitiesIn, capabilityName,
  initialCapabilitySelection, remoteEnabledCapabilityIds, recommendedCapabilityIds,
  type AppIdentifier, type Capability, type CapabilityGroup, type CapabilityOutcome, type EntitlementReport,
} from "../entitlements"
import type { StepError } from "../engine"
import { EDGE, WideButton, type Palette } from "./design"
import { entitlements, useEntitlements } from "./entitlement-manager"
import { FailureSection, WorkingRow } from "./list-rows"
import { RunBar } from "./run-screen"

const ACTION: Palette = { fill: "systemBlue", onFill: "white", text: "systemBlue" }

const GROUP_TITLE: Record<CapabilityGroup, TranslationKey> = {
  memory: "entitlements.group.memory",
  other: "entitlements.group.other",
}

function Failure({ failure }: { failure: StepError | null }) {
  if (failure === null) return null
  return <FailureSection message={t(failure.key, failure.params)} onClose={() => entitlements.closeFailure()} />
}

function AppRow({ app, outcomes }: { app: AppIdentifier, outcomes: CapabilityOutcome[] | undefined }) {
  const granted = outcomes?.filter(outcome => outcome.ok).length ?? 0
  const remote = remoteEnabledCapabilityIds(app.features).size
  return (
    <VStack alignment="leading" spacing={3} padding={{ vertical: 2 }}>
      <Text font="body" foregroundStyle="label" lineLimit={1}>{appDisplayName(app)}</Text>
      <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle">{app.identifier}</Text>
      {remote > 0 ? <Text font="caption" foregroundStyle="systemGreen">{t("entitlements.remoteEnabled", { count: remote })}</Text> : null}
      {outcomes !== undefined
        ? (
          <Text font="caption" foregroundStyle={granted > 0 ? "systemGreen" : "systemOrange"}>
            {t("entitlements.lastRun", { count: granted, total: outcomes.length })}
          </Text>
        )
        : null}
    </VStack>
  )
}

export function EntitlementsPage() {
  useEntitlements()
  const manager = entitlements
  const { apps, team } = manager

  useEffect(() => {
    manager.autoLoad()
  }, [])

  return (
    <List
      navigationTitle={t("tool.entitlements")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarTrailing">
            {manager.working
              ? <ProgressView />
              : <Button title={t("entitlements.refresh")} systemImage="arrow.clockwise" action={() => { void manager.load() }} disabled={manager.busy} />}
          </ToolbarItem>
        </Toolbar>
      }
    >
      <Failure failure={manager.failure} />
      <Section header={team !== null ? <Text textCase={null}>{t("entitlements.team", { name: team.name, teamId: team.teamId })}</Text> : undefined}>
        {apps.length > 0
          ? apps.map(app => (
            <NavigationLink key={app.appIdId} destination={<EntitlementPicker app={app} />}>
              <AppRow app={app} outcomes={manager.outcomes[app.appIdId]} />
            </NavigationLink>
          ))
          : manager.working
            ? <WorkingRow title={t(manager.signedIn ? "entitlements.refreshing" : "entitlements.signingIn")} />
            : manager.loaded
              ? <Text foregroundStyle="secondaryLabel">{t("entitlements.empty.title")}</Text>
              : <Button title={t("entitlements.load")} action={() => { void manager.load() }} disabled={manager.busy} />}
      </Section>
    </List>
  )
}

function CapabilityRow({ capability, selected, remoteEnabled, outcome, locked, onToggle }: {
  capability: Capability
  selected: boolean
  remoteEnabled: boolean
  outcome: CapabilityOutcome | undefined
  locked: boolean
  onToggle: () => void
}) {
  return (
    <Button action={onToggle} disabled={locked}>
      <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
        <Image
          systemName={selected ? "checkmark.circle.fill" : "circle"}
          font="body"
          foregroundStyle={selected ? "systemBlue" : "tertiaryLabel"}
        />
        <Text font="body" foregroundStyle="label" lineLimit={1} truncationMode="middle" frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {capability.name}
        </Text>
        {remoteEnabled ? <Text font="subheadline" foregroundStyle="systemGreen">{t("entitlements.remoteOn")}</Text> : null}
        {outcome !== undefined && !outcome.ok ? <Image systemName="xmark.circle.fill" foregroundStyle="systemOrange" /> : null}
      </HStack>
    </Button>
  )
}

function Report({ report }: { report: EntitlementReport }) {
  const granted = report.outcomes.filter(outcome => outcome.ok)
  const refused = report.outcomes.filter(outcome => !outcome.ok)
  const appGroups = report.outcomes.some(outcome => outcome.capability === APP_GROUPS_CAPABILITY)
  return (
    <Section>
      <Text fontWeight="semibold" foregroundStyle={granted.length > 0 ? "systemGreen" : "systemOrange"}>
        {t("entitlements.enabled", { count: granted.length, total: report.outcomes.length })}
      </Text>
      {appGroups ? <Text font="subheadline" foregroundStyle="secondaryLabel" multilineTextAlignment="leading">{t("entitlements.results.appGroups")}</Text> : null}
      {refused.map(outcome => (
        <VStack key={outcome.capability} alignment="leading" spacing={2}>
          <Text font="subheadline" fontWeight="semibold" multilineTextAlignment="leading">{capabilityName(outcome.capability)}</Text>
          <Text font="footnote" foregroundStyle="secondaryLabel" multilineTextAlignment="leading">{outcome.error}</Text>
        </VStack>
      ))}
      <Button title={t("button.close")} action={() => entitlements.closeReport()} />
    </Section>
  )
}

export function EntitlementPicker({ app }: { app: AppIdentifier }) {
  useEntitlements()
  const manager = entitlements
  const selected = useObservable<Set<string>>(initialCapabilitySelection(app.features))
  const picked = selected.value ?? new Set<string>()
  const outcomes = manager.outcomes[app.appIdId]
  const applying = manager.applyingId === app.appIdId
  const remoteEnabled = remoteEnabledCapabilityIds(app.features)
  const report = manager.report()

  const toggle = (id: string): void => {
    const next = new Set(picked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selected.setValue(next)
  }

  return (
    <List
      navigationTitle={appDisplayName(app)}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarTrailing">
            <Menu label={<Image systemName="ellipsis.circle" accessibilityLabel={t("entitlements.presets")} />}>
              <Button title={t("entitlements.recommended")} action={() => selected.setValue(recommendedCapabilityIds())} />
              <Button title={t("entitlements.selectAll")} action={() => selected.setValue(allCapabilityIds())} />
              <Button title={t("entitlements.none")} action={() => selected.setValue(new Set<string>())} />
            </Menu>
          </ToolbarItem>
        </Toolbar>
      }
      safeAreaInset={{
        bottom: {
          content: (
            <VStack spacing={0}>
              <VStack padding={{ horizontal: EDGE, vertical: 12 }}>
                <WideButton
                  title={applying ? t("entitlements.applying") : t("entitlements.apply", { count: picked.size })}
                  palette={ACTION}
                  busy={applying}
                  disabled={picked.size === 0 || manager.busy}
                  action={() => { void manager.enable(Array.from(picked), app) }}
                />
              </VStack>
              <RunBar />
            </VStack>
          ),
        },
      }}
    >
      {report !== null && report.app.appIdId === app.appIdId ? <Report report={report} /> : null}
      <Failure failure={manager.failure} />
      {CAPABILITY_GROUPS.map((group, index) => (
        <Section
          key={group}
          header={
            <HStack spacing={6}>
              <Text>{t(GROUP_TITLE[group])}</Text>
              {group === "other"
                ? (
                  <Text
                    font="caption2"
                    fontWeight="semibold"
                    textCase={null}
                    foregroundStyle="secondaryLabel"
                    padding={{ horizontal: 6, vertical: 1 }}
                    background={<Capsule fill="tertiarySystemFill" />}
                  >
                    {t("entitlements.beta")}
                  </Text>
                )
                : null}
            </HStack>
          }
          footer={index === CAPABILITY_GROUPS.length - 1 ? <Text>{t("entitlements.apply.note")}</Text> : undefined}
        >
          {capabilitiesIn(group).map(capability => (
            <CapabilityRow
              key={capability.id}
              capability={capability}
              selected={picked.has(capability.id)}
              remoteEnabled={remoteEnabled.has(capability.id)}
              outcome={outcomes?.find(outcome => outcome.capability === capability.id)}
              locked={manager.busy}
              onToggle={() => toggle(capability.id)}
            />
          ))}
        </Section>
      ))}
    </List>
  )
}
