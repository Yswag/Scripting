import {
  Button, HStack, Image, Navigation, NavigationStack, ProgressView, Rectangle, ScrollView, Spacer, Text,
  Toolbar, ToolbarItem, VStack, ZStack, useObservable,
  type Color,
} from "scripting"
import { daysLeft, expiryOf, urgencyOf, type InstalledRecord } from "../apps"
import type { RefreshJob } from "../engine"
import { t } from "../i18n"
import { lookOf } from "./app-icons"
import {
  AppIcon, Caption, DayGauge, EmptyState, Hairline, MARGIN, WideButton, lifeColor, type Palette,
} from "./design"
import { engine, useLiveTick } from "./engine"
import { RunBar } from "./home"

const STOP: Palette = { fill: "systemRed", onFill: "white", text: "systemRed" }
const NEUTRAL: Palette = { fill: "label", onFill: "systemBackground", text: "label" }

interface Status {
  text: string
  color: Color
  days: number
  busy: boolean
}

function shortDate(date: Date): string {
  try {
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

function statusOf(record: InstalledRecord, job: RefreshJob | undefined, enabling: boolean): Status {
  const left = daysLeft(record)
  const days = left === null ? 0 : Math.max(0, Math.min(7, left))
  if (enabling) return { text: t("apps.jitWorking"), color: "secondaryLabel", days, busy: true }
  if (job?.state === "pending" || job?.state === "working") return { text: t("apps.refreshingShort"), color: "secondaryLabel", days, busy: true }
  if (job?.state === "done") return { text: t("apps.refreshedShort"), color: "systemGreen", days: 7, busy: false }
  if (job?.state === "failed") return { text: t("state.failed"), color: "systemRed", days, busy: false }
  if (record.deviceState === "missing") return { text: t("apps.device.missing"), color: "tertiaryLabel", days: 0, busy: false }
  if (record.deviceState === "foreign") return { text: t("apps.device.foreign"), color: "systemOrange", days: 0, busy: false }
  if (record.deviceState === "stale") return { text: t("apps.device.stale"), color: "systemOrange", days, busy: false }
  if (record.certificateStatus === "revoked") return { text: t("apps.revoked"), color: "systemRed", days: 0, busy: false }
  if (record.certificateStatus === "expired") return { text: t("apps.expiredPill"), color: "systemRed", days: 0, busy: false }
  const expiry = expiryOf(record)
  if (expiry === null || left === null) return { text: t("apps.noProfile"), color: "tertiaryLabel", days: 0, busy: false }
  if (urgencyOf(record) === "expired") return { text: t("apps.expired", { date: shortDate(expiry) }), color: "systemRed", days: 0, busy: false }
  if (left <= 0) return { text: t("apps.expiresToday"), color: "systemRed", days: 0, busy: false }
  if (left === 1) return { text: t("apps.expiresTomorrow"), color: lifeColor(1), days, busy: false }
  return { text: t("apps.expiresInDays", { days: left }), color: lifeColor(left), days, busy: false }
}

async function askToRemove(record: InstalledRecord): Promise<void> {
  const index = await Dialog.actionSheet({
    title: t("apps.removeTitle", { name: record.name }),
    message: t("apps.removeMessage"),
    actions: [{ label: t("apps.removeAction"), destructive: true }],
  })
  if (index === 0) engine.forgetInstalledApp(record.identifier)
}

function RecordRow({ record, owned }: { record: InstalledRecord, owned: boolean }) {
  useLiveTick()
  const job = engine.refreshJobs.find(candidate => candidate.bundleId === record.identifier)
  const enabling = engine.enablingJIT === record.identifier
  const status = statusOf(record, job, enabling)
  const look = lookOf(record.identifier, record.teamId)
  const gone = record.deviceState === "missing" || record.deviceState === "foreign"
  const canRefresh = owned && !gone && !status.busy
  const refreshFailure = status.busy || gone ? null : record.refreshFailure
  const failure = refreshFailure ?? engine.jitFailureOf(record.identifier)

  return (
    <VStack
      alignment="leading"
      spacing={6}
      padding={{ vertical: 14 }}
      contentShape="rect"
      opacity={record.deviceState === "missing" ? 0.45 : 1}
      contextMenu={{
        menuItems: (
          <VStack>
            {canRefresh
              ? <Button title={t("sources.refresh")} systemImage="arrow.clockwise" action={() => { engine.refreshApps([record.identifier]) }} />
              : null}
            <Button title={t("apps.jitAction")} systemImage="bolt" action={() => { void engine.enableJIT(record.identifier) }} />
            <Button title={t("apps.removeAction")} systemImage="trash" role="destructive" action={() => { void askToRemove(record) }} />
          </VStack>
        ),
      }}
    >
      <HStack spacing={14}>
        <AppIcon url={look.url} file={look.file} name={record.name} size={52} saturation={record.deviceState === "missing" ? 0 : 1} />
        <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="body" fontWeight="semibold" lineLimit={1}>{record.name}</Text>
          <Text font="caption2" fontDesign="monospaced" foregroundStyle="tertiaryLabel" lineLimit={1} truncationMode="middle">
            {record.version.length > 0 ? `${record.identifier} · ${record.version}` : record.identifier}
          </Text>
        </VStack>
        <Button action={() => { engine.refreshApps([record.identifier]) }} buttonStyle="plain" disabled={!canRefresh}>
          <VStack alignment="trailing" spacing={7} contentShape="rect">
            <ZStack frame={{ height: 18 }} alignment="trailing">
              {status.busy
                ? <ProgressView controlSize="small" />
                : <DayGauge days={status.days} color={status.color} />}
            </ZStack>
            <Caption color={status.color}>{status.text}</Caption>
          </VStack>
        </Button>
      </HStack>
      {failure.length > 0
        ? <Text font="footnote" foregroundStyle="systemRed" multilineTextAlignment="leading" padding={{ leading: 66 }}>{failure}</Text>
        : null}
    </VStack>
  )
}

interface Group {
  key: string
  account: string
  teamId: string
  current: boolean
  records: InstalledRecord[]
}

function groupsOf(records: InstalledRecord[], current: string | null, refreshable: Set<string>): Group[] {
  const groups = new Map<string, Group>()
  for (const record of records) {
    const account = record.account.trim()
    const team = record.teamId.trim()
    const key = account.length > 0 ? account.toLowerCase() : team.length > 0 ? team : "unknown"
    const mine = refreshable.has(record.identifier) || (current !== null && account.toLowerCase() === current.toLowerCase())
    const group = groups.get(key) ?? { key, account, teamId: team, current: false, records: [] }
    group.current = group.current || mine
    group.records.push(record)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1
    return (a.account || a.teamId).localeCompare(b.account || b.teamId)
  })
}

function GroupHeader({ group, switching, onSwitch }: { group: Group, switching: boolean, onSwitch: (account: string) => void }) {
  const title = group.account.length > 0 ? group.account : group.teamId.length > 0 ? `Team ${group.teamId}` : t("apps.unknownAccount")
  const isCustomCert = group.records.every(r => r.signerKind === "customCert")
  const saved = !isCustomCert && engine.savedAccounts.some(account => account.toLowerCase() === group.account.toLowerCase())
  return (
    <HStack padding={{ top: 26, bottom: 10 }}>
      <Caption color="secondaryLabel" verbatim>{title}</Caption>
      <Spacer />
      {isCustomCert
        ? <Caption color="secondaryLabel">{t("apps.customCertBadge")}</Caption>
        : group.current
          ? <Caption color="systemGreen">{t("settings.account.inUse")}</Caption>
          : saved
            ? (
              <Button action={() => onSwitch(group.account)} buttonStyle="plain" disabled={switching || engine.isRunning || engine.accountBusy}>
                <Caption color="label">{switching ? t("apps.switchingAccount") : t("apps.switchAccount")}</Caption>
              </Button>
            )
            : <Caption>{t("apps.otherAccountBadge")}</Caption>}
    </HStack>
  )
}

function Soonest({ records, owned }: { records: InstalledRecord[], owned: string[] }) {
  const candidates = records
    .filter(record => owned.includes(record.identifier) && record.deviceState !== "missing" && record.deviceState !== "foreign")
    .map(record => ({ record, left: daysLeft(record) }))
    .filter((entry): entry is { record: InstalledRecord, left: number } => entry.left !== null)
    .sort((a, b) => a.left - b.left)
  const first = candidates[0]
  const left = first === undefined ? null : Math.max(0, first.left)
  return (
    <VStack alignment="leading" spacing={0}>
      <HStack alignment="firstTextBaseline" spacing={4} padding={{ top: 6 }}>
        <Text font={76} fontWeight="thin" monospacedDigit kerning={-2} foregroundStyle={left === null ? "tertiaryLabel" : lifeColor(left)}>
          {left === null ? "—" : `${left}`}
        </Text>
        <Text font="title2" fontWeight="light" foregroundStyle="secondaryLabel">{t("apps.daysUnit")}</Text>
      </HStack>
      {first !== undefined
        ? <Text font="subheadline" foregroundStyle="secondaryLabel">{t("apps.soonest", { name: first.record.name })}</Text>
        : null}
    </VStack>
  )
}

export function AppsPage({ onSettings, onShowInstall }: { onSettings: () => void, onShowInstall: () => void }) {
  const dismiss = Navigation.useDismiss()
  useLiveTick()
  const switching = useObservable<string | null>(null)

  const records = engine.installedApps
  const refreshable = new Set(engine.refreshableApps.map(record => record.identifier))
  const refreshing = engine.isRefreshing
  const checking = engine.isCheckingDevice
  const groups = groupsOf(records, engine.savedAccount, refreshable)

  const switchTo = (account: string) => {
    if (switching.value !== null || engine.isRunning || engine.accountBusy) return
    switching.setValue(account)
    void engine.useAccount(account).finally(() => switching.setValue(null))
  }

  return (
    <NavigationStack>
      <ScrollView
        navigationTitle=""
        navigationBarTitleDisplayMode="inline"
        toolbar={
          <Toolbar>
            <ToolbarItem placement="topBarLeading">
              <Button title={t("button.close")} systemImage="xmark" action={dismiss} />
            </ToolbarItem>
            <ToolbarItem placement="topBarTrailing">
              <Button title={t("button.settings")} systemImage="gearshape" action={onSettings} />
            </ToolbarItem>
          </Toolbar>
        }
        safeAreaInset={{ bottom: { content: <RunBar onOpen={onShowInstall} /> } }}
      >
        <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN, bottom: 40 }}>
          <Caption>{`${t("tab.apps")} · ${records.length}`}</Caption>
          {records.length === 0
            ? <EmptyState systemImage="checkmark.seal" title={t("apps.empty")} />
            : (
              <VStack alignment="leading" spacing={0}>
                <Soonest records={records} owned={[...refreshable]} />
                <HStack spacing={12} padding={{ top: 20 }}>
                  <WideButton
                    title={refreshing ? t("apps.stop") : t("apps.refreshAll")}
                    palette={refreshing ? STOP : NEUTRAL}
                    disabled={!refreshing && (refreshable.size === 0 || engine.isRunning)}
                    action={() => { if (refreshing) engine.cancelRefresh(); else engine.refreshApps() }}
                  />
                  <Button action={() => { void engine.checkDeviceRecords() }} buttonStyle="plain" disabled={checking || refreshing || engine.isRunning}>
                    <ZStack frame={{ width: 50, height: 50 }} background={<Rectangle fill="tertiarySystemFill" clipShape="capsule" />}>
                      {checking
                        ? <ProgressView controlSize="small" />
                        : <Image systemName="antenna.radiowaves.left.and.right" font="body" fontWeight="semibold" foregroundStyle="label" accessibilityLabel={t("apps.check")} />}
                    </ZStack>
                  </Button>
                </HStack>
                {groups.map(group => (
                  <VStack key={group.key} alignment="leading" spacing={0}>
                    <GroupHeader group={group} switching={switching.value?.toLowerCase() === group.account.toLowerCase()} onSwitch={switchTo} />
                    <Hairline />
                    {group.records.map((record, index) => (
                      <VStack key={record.identifier} spacing={0}>
                        {index > 0 ? <Hairline /> : null}
                        <RecordRow record={record} owned={refreshable.has(record.identifier)} />
                      </VStack>
                    ))}
                    <Hairline />
                  </VStack>
                ))}
              </VStack>
            )}
        </VStack>
      </ScrollView>
    </NavigationStack>
  )
}
