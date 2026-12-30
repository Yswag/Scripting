import { HStack, ProgressView, ScrollView, Spacer, Text, VStack } from "scripting"
import type { AppId } from "../apple"
import { t } from "../i18n"
import { Caption, EmptyState, FADE, Hairline, MARGIN, RISE, SETTLE, SkeletonRows, WideButton, shortDate, usePalette } from "./design"
import { engine, useLiveTick } from "./engine"

const FAR_AWAY_MS = 300 * 24 * 60 * 60 * 1000

function expiryTime(appId: AppId): number {
  return appId.expirationDate?.getTime() ?? Number.POSITIVE_INFINITY
}

function expiryDate(date: Date): string {
  if (date.getTime() - Date.now() > FAR_AWAY_MS) return shortDate(date.toISOString())
  return `${date.getMonth() + 1}/${date.getDate()}`
}

function installedNames(): Map<string, string> {
  const records = [...engine.installedTvApps, ...engine.installedApps]
  return new Map(records.map(record => [record.identifier, record.name]))
}

function AppIdRow({ appId, name }: { appId: AppId, name: string }) {
  const date = appId.expirationDate ?? null
  return (
    <VStack alignment="leading" spacing={4} padding={{ vertical: 14 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <HStack alignment="firstTextBaseline" spacing={12}>
        <Text font="body" fontWeight="semibold" lineLimit={1}>{name}</Text>
        <Spacer />
        {date !== null
          ? <Text font="subheadline" monospacedDigit foregroundStyle="secondaryLabel" fixedSize>{t("home.appIds.expires", { date: expiryDate(date) })}</Text>
          : null}
      </HStack>
      <Caption verbatim>{appId.identifier}</Caption>
    </VStack>
  )
}

export function AppIdsSheet() {
  useLiveTick()
  const neutral = usePalette(undefined)
  const { listing, loading, failure } = engine.appIdStatus
  const quota = engine.appIdQuota
  const names = installedNames()
  const appIds = [...(listing?.appIds ?? [])].sort((a, b) => expiryTime(a) - expiryTime(b))
  const available = listing?.availableQuantity ?? null
  const title = available !== null
    ? t("home.appIds.available", { count: available })
    : quota !== null ? `${quota.used} / ${quota.total}` : t("home.cell.appIds")
  const phase = `${loading}|${appIds.length}|${failure ?? ""}`

  return (
    <ScrollView
      presentationDetents={["medium", "large"]}
      presentationDragIndicator="visible"
      onAppear={() => { void engine.refreshAppIds() }}
      refreshable={async () => { await engine.refreshAppIds() }}
    >
      <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN, top: 32, bottom: 24 }} animation={{ animation: SETTLE, value: phase }}>
        <HStack spacing={12}>
          <Caption>{t("home.cell.appIds")}</Caption>
          <Spacer />
          {loading && listing !== null ? <ProgressView controlSize="small" /> : null}
        </HStack>
        <Text font={34} fontWeight="bold" kerning={-1} lineLimit={1} minScaleFactor={0.6} contentTransition="numericText" padding={{ top: 8 }}>{title}</Text>
        <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle" padding={{ top: 4, bottom: 14 }}>{engine.savedAccount ?? ""}</Text>
        {failure !== null
          ? (
            <VStack key="failure" alignment="leading" spacing={16} padding={{ vertical: 10 }} transition={FADE}>
              <Text font="subheadline" foregroundStyle="systemRed" multilineTextAlignment="leading">{failure}</Text>
              <WideButton title={t("home.retry")} palette={neutral} action={() => { void engine.refreshAppIds() }} />
            </VStack>
          )
          : null}
        {listing !== null
          ? appIds.length > 0
            ? (
              <VStack key="list" spacing={0} transition={RISE}>
                {appIds.map((appId, index) => (
                  <VStack key={appId.appIdId} spacing={0}>
                    {index > 0 ? <Hairline /> : null}
                    <AppIdRow appId={appId} name={names.get(appId.identifier) ?? (appId.name || appId.identifier)} />
                  </VStack>
                ))}
              </VStack>
            )
            : <EmptyState key="empty" systemImage="questionmark.app.dashed" title={t("entitlements.empty.title")} />
          : failure === null ? <VStack key="loading" transition={FADE}><SkeletonRows /></VStack> : null}
      </VStack>
    </ScrollView>
  )
}
