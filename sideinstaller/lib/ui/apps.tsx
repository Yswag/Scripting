import {
  Button, Capsule, HStack, Image, List, ProgressView, Section, Spacer, Text, Toolbar, ToolbarItem, ToolbarSpacer,
  VStack, useObservable,
} from "scripting"
import { t } from "../i18n"
import { signInWithAccount } from "./account-sign-in"
import { lookOf } from "./app-icons"
import { AppIcon, EmptyState } from "./design"
import { engine, useLiveTick } from "./engine"
import { liquidGlassAvailable } from "./glass"
import { installedEntries, installedStatus, isGone, jobOf, refreshableKeys, soonestFirst, type InstalledEntry } from "./installed"
import { InstalledMenu, refreshEntry } from "./installed-actions"
import { RunBar } from "./run-screen"

const ROW_ICON = 44

function DeviceTag({ name, tv }: { name: string, tv: boolean }) {
  return (
    <HStack spacing={3} padding={{ horizontal: 6, vertical: 2 }} background={<Capsule fill="tertiarySystemFill" />}>
      <Image systemName={tv ? "appletv" : "iphone"} font={10} fontWeight="semibold" foregroundStyle="secondaryLabel" />
      <Text font="caption2" fontWeight="medium" foregroundStyle="secondaryLabel" lineLimit={1} fixedSize>{name}</Text>
    </HStack>
  )
}

function RecordRow({ entry, owned, showDevice }: { entry: InstalledEntry, owned: boolean, showDevice: boolean }) {
  useLiveTick()
  const { record, tv, device } = entry
  const enabling = !tv && engine.enablingJIT === record.identifier
  const status = installedStatus(record, jobOf(entry), enabling, engine.isUninstalling(entry.tvUdid, record.identifier))
  const look = lookOf(record.identifier, record.teamId)
  const gone = isGone(record)
  const canRefresh = owned && !gone && !status.busy
  const refreshFailure = status.busy || gone ? null : record.refreshFailure
  const failure = tv ? refreshFailure ?? "" : refreshFailure ?? engine.jitFailureOf(record.identifier)

  const content = (
    <VStack
      alignment="leading"
      spacing={6}
      padding={{ vertical: 2 }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      contentShape="rect"
      opacity={record.deviceState === "missing" ? 0.45 : 1}
      contextMenu={{ menuItems: <InstalledMenu entry={entry} canRefresh={canRefresh} uninstalling={engine.isUninstalling(entry.tvUdid, record.identifier)} /> }}
    >
      <HStack spacing={12}>
        <AppIcon url={look.url} file={look.file} name={record.name} size={ROW_ICON} saturation={record.deviceState === "missing" ? 0 : 1} />
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <HStack spacing={6}>
            <Text font="body" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{record.name}</Text>
            {showDevice ? <DeviceTag name={device} tv={tv} /> : null}
          </HStack>
          <Text font="caption2" fontDesign="monospaced" foregroundStyle="tertiaryLabel" lineLimit={1} truncationMode="middle">
            {record.version.length > 0 ? `${record.identifier} · ${record.version}` : record.identifier}
          </Text>
        </VStack>
        <HStack spacing={6} fixedSize>
          {status.busy
            ? <ProgressView controlSize="small" />
            : (
              <Text
                font="caption"
                fontWeight="semibold"
                monospacedDigit
                foregroundStyle={status.color}
                padding={{ horizontal: 9, vertical: 4 }}
                background={<Capsule fill="tertiarySystemFill" />}
              >
                {status.text}
              </Text>
            )}
        </HStack>
      </HStack>
      {failure.length > 0
        ? <Text font="footnote" foregroundStyle="systemRed" multilineTextAlignment="leading" padding={{ leading: ROW_ICON + 12 }}>{failure}</Text>
        : null}
    </VStack>
  )

  return canRefresh ? <Button action={() => refreshEntry(entry)} buttonStyle="plain">{content}</Button> : content
}

interface Group {
  key: string
  account: string
  teamId: string
  current: boolean
  entries: InstalledEntry[]
}

function groupsOf(entries: InstalledEntry[], current: string | null, owned: Set<string>): Group[] {
  const groups = new Map<string, Group>()
  for (const entry of entries) {
    const record = entry.record
    const account = record.account.trim()
    const team = record.teamId.trim()
    const key = account.length > 0 ? account.toLowerCase() : team.length > 0 ? team : "unknown"
    const mine = owned.has(entry.key) || (current !== null && account.toLowerCase() === current.toLowerCase())
    const group = groups.get(key) ?? { key, account, teamId: team, current: false, entries: [] }
    group.current = group.current || mine
    group.entries.push(entry)
    groups.set(key, group)
  }
  return [...groups.values()]
    .map(group => ({ ...group, entries: soonestFirst(group.entries) }))
    .sort((a, b) => {
      if (a.current !== b.current) return a.current ? -1 : 1
      return (a.account || a.teamId).localeCompare(b.account || b.teamId)
    })
}

function GroupHeader({ group, switching, onSwitch }: { group: Group, switching: boolean, onSwitch: (account: string) => void }) {
  const title = group.account.length > 0 ? group.account : group.teamId.length > 0 ? `Team ${group.teamId}` : t("apps.unknownAccount")
  const isCustomCert = group.entries.every(entry => entry.record.signerKind === "customCert")
  const saved = !isCustomCert && engine.savedAccounts.some(account => account.toLowerCase() === group.account.toLowerCase())
  const needsSignIn = saved && engine.accountNeedsSignIn(group.account)
  const idle = needsSignIn ? t("settings.account.signInAgain") : t("apps.switchAccount")
  const busy = needsSignIn ? t("settings.account.signingIn") : t("apps.switchingAccount")
  return (
    <HStack spacing={8}>
      <Text font="footnote" fontWeight="medium" textCase={null} foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle">
        {title}
      </Text>
      <Spacer />
      {isCustomCert
        ? <Text font="caption" textCase={null} foregroundStyle="secondaryLabel">{t("apps.customCertBadge")}</Text>
        : group.current && !needsSignIn
          ? <Text font="caption" fontWeight="medium" textCase={null} foregroundStyle="systemGreen">{t("settings.account.inUse")}</Text>
          : saved
            ? (
              <Button action={() => onSwitch(group.account)} buttonStyle="plain" disabled={switching || engine.isRunning || engine.isRefreshing || engine.accountBusy}>
                <Text font="caption" fontWeight="semibold" textCase={null} foregroundStyle={needsSignIn ? "systemOrange" : "label"}>
                  {switching ? busy : idle}
                </Text>
              </Button>
            )
            : <Text font="caption" textCase={null} foregroundStyle="tertiaryLabel">{t("apps.otherAccountBadge")}</Text>}
    </HStack>
  )
}

export function AppsPage({ zoom }: { zoom?: { id: string, namespace: NamespaceID } } = {}) {
  useLiveTick()
  const switching = useObservable<string | null>(null)
  const transition = zoom !== undefined ? { type: "zoom" as const, sourceID: zoom.id, namespace: zoom.namespace } : undefined

  const owned = refreshableKeys()
  const entries = installedEntries()
  const total = entries.length
  const showDevice = entries.some(entry => entry.tv)
  const refreshing = engine.isRefreshing
  const checking = engine.isCheckingDevice
  const groups = groupsOf(entries, engine.savedAccount, owned)

  const switchTo = (account: string): void => {
    if (switching.value !== null || engine.isRunning || engine.isRefreshing || engine.accountBusy) return
    switching.setValue(account)
    void signInWithAccount(account).finally(() => switching.setValue(null))
  }

  if (total === 0) {
    return (
      <VStack
        navigationTitle={t("home.installed")}
        navigationBarTitleDisplayMode="inline"
        navigationTransition={transition}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        safeAreaInset={{ bottom: { content: <RunBar /> } }}
      >
        <EmptyState systemImage="checkmark.seal" title={t("apps.empty")} />
      </VStack>
    )
  }

  return (
    <List
      navigationTitle={t("home.installed")}
      navigationBarTitleDisplayMode="inline"
      navigationTransition={transition}
      listStyle="insetGroup"
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarTrailing">
            <Button
              action={() => { void engine.checkDeviceRecords() }}
              disabled={checking || refreshing || engine.isRunning || engine.hasUninstalls}
              accessibilityLabel={t("apps.check")}
            >
              {checking
                ? <ProgressView controlSize="small" />
                : <Image systemName="checkmark.shield" />}
            </Button>
          </ToolbarItem>
          {liquidGlassAvailable() ? <ToolbarSpacer sizing="fixed" placement="topBarTrailing" /> : null}
          <ToolbarItem placement="topBarTrailing">
            <Button
              action={() => { if (refreshing) engine.cancelRefresh(); else void engine.refreshAll() }}
              disabled={!refreshing && (owned.size === 0 || engine.isRunning)}
            >
              <Text fontWeight="semibold" foregroundStyle={refreshing ? "systemRed" : "label"}>
                {refreshing ? t("apps.stop") : t("apps.refreshAll")}
              </Text>
            </Button>
          </ToolbarItem>
        </Toolbar>
      }
    >
      {groups.map(group => (
        <Section
          key={group.key}
          header={
            <GroupHeader
              group={group}
              switching={switching.value?.toLowerCase() === group.account.toLowerCase()}
              onSwitch={switchTo}
            />
          }
        >
          {group.entries.map(entry => (
            <RecordRow
              key={entry.key}
              entry={entry}
              owned={owned.has(entry.key)}
              showDevice={showDevice}
            />
          ))}
        </Section>
      ))}
    </List>
  )
}
