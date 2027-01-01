import {
  Button, Circle, Divider, HStack, Image, Menu, NamespaceReader, Navigation, NavigationLink, NavigationStack,
  ProgressView, Rectangle, RoundedRectangle, ScrollView, Spacer, Text, Toolbar, ToolbarItem, ToolbarSpacer, VStack,
  ZStack, useColorScheme, useEffect, useObservable, type Color,
} from "scripting"
import type { TvRecord } from "../atv"
import { t } from "../i18n"
import { SIGNET_SOURCE_URL } from "../signet"
import { releaseOf, type AppMatch } from "../sources"
import { signInWithAccount, signInWithNewAccount } from "./account-sign-in"
import { AddSourceItems } from "./add-source"
import { lookOf } from "./app-icons"
import { AppIcon, Hairline, megabytes, tintRgba, tintWash, usePalette } from "./design"
import { TONE_COLOR, phoneStatus, tvStatus, usePhoneLink, useTvLink, type LinkStatus } from "./device-link"
import { Dock } from "./dock"
import { engine, useLiveTick } from "./engine"
import { GlassButton, GlassGroup, glassSurface, liquidGlassAvailable } from "./glass"
import { installedEntries, installedStatus, isGone, jobOf, refreshableKeys, soonestFirst, type InstalledEntry } from "./installed"
import { InstalledMenu } from "./installed-actions"
import { ipaImporter } from "./ipa-importer"
import { lazyPage } from "./lazy"
import { runPresenter } from "./run-presenter"
import { refreshSources, refreshStaleSources, shelfOf, targetSources } from "./shelf"
import { useSources } from "./source-manager"
import { TargetPicker, useTvTarget } from "./target-picker"

const SettingsPage = lazyPage(() => import("./settings").then(m => m.SettingsPage))
const AllAppsPage = lazyPage<{ searching?: boolean }>(() => import("./source-apps").then(m => m.AllAppsPage))
const SourceDirectoryPage = lazyPage(() => import("./source-directory").then(m => m.SourceDirectoryPage))
const AppleTvPage = lazyPage(() => import("./apple-tv").then(m => m.AppleTvPage))
const PairingPage = lazyPage(() => import("./pairing").then(m => m.PairingPage))
const AppsPage = lazyPage<{ zoom?: { id: string, namespace: NamespaceID } }>(() => import("./apps").then(m => m.AppsPage))
const AppDetail = lazyPage(() => import("./app-detail").then(m => m.AppDetail))

function warmPages(): void {
  SettingsPage.preload()
  AllAppsPage.preload()
  SourceDirectoryPage.preload()
  AppleTvPage.preload()
  PairingPage.preload()
  AppsPage.preload()
  AppDetail.preload()
}

const EDGE = 18
const SHOWN_APPS = 8
const SHOWN_INSTALLED = 4
const EXPLORE_CARD_WIDTH = 272
const SETTLE = Animation.smooth({ duration: 0.35 })

type Route =
  | { page: "settings" }
  | { page: "search" }
  | { page: "directory" }
  | { page: "appleTv" }
  | { page: "pairing" }

function RoutePage({ route, onTvPaired }: { route: Route, onTvPaired: (record: TvRecord) => void }) {
  switch (route.page) {
    case "settings": return <SettingsPage />
    case "search": return <AllAppsPage searching />
    case "directory": return <SourceDirectoryPage />
    case "appleTv": return <AppleTvPage onPaired={onTvPaired} />
    case "pairing": return <PairingPage />
  }
}

export function DevicePill({ name, status }: { name: string, status: LinkStatus }) {
  const healthy = status.tone === "ready" || status.tone === "pending"
  return (
    <HStack spacing={7} padding={{ horizontal: 4 }}>
      <Circle fill={TONE_COLOR[status.tone]} frame={{ width: 7, height: 7 }} />
      <Text font="subheadline" fontWeight="medium" foregroundStyle="label" lineLimit={1} frame={{ maxWidth: 130 }}>
        {healthy ? name : t(status.key)}
      </Text>
    </HStack>
  )
}

function DeviceMenu({ onAddTv }: { onAddTv: () => void }) {
  useLiveTick()
  const { target } = useTvTarget()
  const phone = usePhoneLink(target === null)
  const tv = useTvLink(target)
  const phoneName = engine.pairedDevice?.name ?? "iPhone"
  return (
    <Menu
      disabled={engine.inRun}
      label={<DevicePill name={target?.name ?? phoneName} status={target === null ? phoneStatus(phone) : tvStatus(tv)} />}
    >
      <TargetPicker />
      <Divider />
      <Button title={t("install.target.addAppleTv")} systemImage="plus" action={onAddTv} />
    </Menu>
  )
}

function needsSignIn(): boolean {
  if (engine.activeSigner?.kind === "customCert") return false
  const account = engine.savedAccount
  return account === null || engine.accountNeedsSignIn(account)
}

function needsPairing(): boolean {
  if (engine.tvTargetUdid !== null) return false
  return engine.pairingMode === "lockdown" ? engine.pairedDevice === null : !engine.hasPairingRecord
}

function AlertStrip({ symbol, title, subtitle, actionTitle, busy = false, locked = false, onAction }: {
  symbol: string
  title: string
  subtitle: string
  actionTitle: string
  busy?: boolean
  locked?: boolean
  onAction: () => void
}) {
  return (
    <HStack
      spacing={12}
      padding={{ horizontal: 14, vertical: 12 }}
      {...glassSurface(
        { cornerRadius: 22 },
        {
          interactive: true,
          tint: "rgba(255,159,10,0.42)",
          fallbackFill: "rgba(255,159,10,0.16)",
          fallbackStroke: "systemOrange",
          strokeOpacity: 0.45,
        },
      )}
    >
      <ZStack frame={{ width: 36, height: 36 }} background={<Circle fill="rgba(255,159,10,0.22)" />}>
        <Image systemName={symbol} font="body" fontWeight="semibold" foregroundStyle="systemOrange" />
      </ZStack>
      <VStack alignment="leading" spacing={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="subheadline" fontWeight="bold" foregroundStyle="label" lineLimit={1}>{title}</Text>
        <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle">{subtitle}</Text>
      </VStack>
      {busy
        ? <ProgressView controlSize="small" />
        : (
          <GlassButton
            title={actionTitle}
            prominent
            solid
            accent="systemOrange"
            ink="white"
            size="small"
            locked={locked}
            action={onAction}
          />
        )}
    </HStack>
  )
}

function ActionTile({ symbol, title, accent, locked, action }: {
  symbol: string
  title: string
  accent: Color
  locked: boolean
  action: () => void
}) {
  return (
    <Button action={action} buttonStyle="plain" disabled={locked} frame={{ maxWidth: "infinity" }}>
      <HStack
        spacing={10}
        padding={{ horizontal: 14, vertical: 13 }}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        contentShape="rect"
        opacity={locked ? 0.45 : 1}
        {...glassSurface({ cornerRadius: 20 }, { interactive: true })}
      >
        <ZStack frame={{ width: 34, height: 34 }} background={<RoundedRectangle cornerRadius={10} style="continuous" fill={accent} />}>
          <Image systemName={symbol} font="subheadline" fontWeight="semibold" foregroundStyle="white" />
        </ZStack>
        <Text font="subheadline" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{title}</Text>
        <Spacer minLength={0} />
      </HStack>
    </Button>
  )
}

function InstalledSectionHeader({ count, refreshing, canRefreshAll, onRefreshAll }: {
  count: number
  refreshing: boolean
  canRefreshAll: boolean
  onRefreshAll: () => void
}) {
  const tap = useObservable(0)
  return (
    <HStack
      spacing={10}
      padding={{ top: 24, bottom: 10 }}
      sensoryFeedback={{ trigger: tap.value ?? 0, feedback: "impactSoft" }}
    >
      <NavigationLink destination={<AppsPage />}>
        <HStack spacing={5} contentShape="rect">
          <Text font="title3" fontWeight="bold" kerning={-0.3} foregroundStyle="label">{t("home.installed")}</Text>
          <Text font="subheadline" fontWeight="medium" monospacedDigit contentTransition="numericText" foregroundStyle="secondaryLabel">
            {count.toLocaleString()}
          </Text>
          <Image systemName="chevron.right" font="caption" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
        </HStack>
      </NavigationLink>
      <Spacer minLength={8} />
      <GlassButton
        key={refreshing ? "stop-refresh" : "refresh-all"}
        title={refreshing ? t("apps.stop") : t("apps.refreshAll")}
        size="small"
        accent={refreshing ? "systemRed" : undefined}
        locked={!refreshing && !canRefreshAll}
        action={() => {
          tap.setValue((tap.value ?? 0) + 1)
          onRefreshAll()
        }}
      />
    </HStack>
  )
}

function BrowseSectionHeader({ total, onBrowse }: { total: number, onBrowse: () => void }) {
  const title = (
    <HStack spacing={5} contentShape="rect">
      <Text font="title3" fontWeight="bold" kerning={-0.3} foregroundStyle="label">{t("home.available")}</Text>
      {total > 0
        ? (
          <Text font="subheadline" fontWeight="medium" monospacedDigit contentTransition="numericText" foregroundStyle="secondaryLabel">
            {total.toLocaleString()}
          </Text>
        )
        : null}
      {total > 0
        ? <Image systemName="chevron.right" font="caption" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
        : null}
    </HStack>
  )
  return (
    <HStack spacing={10} padding={{ top: 24, bottom: 10 }}>
      {total > 0 ? <NavigationLink destination={<AllAppsPage />}>{title}</NavigationLink> : title}
      <Spacer minLength={8} />
      {total > 0
        ? (
          <Menu
            label={
              <HStack
                frame={{ width: 32, height: 32 }}
                contentShape="circle"
                {...glassSurface("circle", { interactive: true })}
              >
                <Image systemName="plus" font="subheadline" fontWeight="semibold" foregroundStyle="label" />
              </HStack>
            }
          >
            <AddSourceItems onBrowse={onBrowse} />
          </Menu>
        )
        : null}
    </HStack>
  )
}

function InstalledRow({ entry, owned, namespace }: { entry: InstalledEntry, owned: boolean, namespace: NamespaceID }) {
  useLiveTick()
  const { record, tv } = entry
  const look = lookOf(record.identifier, record.teamId)
  const status = installedStatus(record, jobOf(entry), !tv && engine.enablingJIT === record.identifier, engine.isUninstalling(entry.tvUdid, record.identifier))
  const jitFailed = !tv && !status.busy && engine.jitFailureOf(record.identifier).length > 0
  const canRefresh = owned && !isGone(record) && !status.busy
  const zoomId = `installed:${entry.key}`
  const toneColor: Color = jitFailed ? "systemRed" : status.color

  return (
    <VStack
      contextMenu={{ menuItems: <InstalledMenu entry={entry} canRefresh={canRefresh} uninstalling={engine.isUninstalling(entry.tvUdid, record.identifier)} /> }}
      matchedTransitionSource={{ id: zoomId, namespace }}
    >
      <NavigationLink destination={<AppsPage zoom={{ id: zoomId, namespace }} />}>
        <HStack spacing={12} padding={{ horizontal: 14, vertical: 12 }} contentShape="rect">
          <AppIcon url={look.url} file={look.file} name={record.name} size={44} saturation={record.deviceState === "missing" ? 0 : 1} />
          <VStack alignment="leading" spacing={7} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <HStack spacing={6} alignment="firstTextBaseline">
              <Text font="body" fontWeight="semibold" foregroundStyle="label" lineLimit={1} minScaleFactor={0.85}>
                {record.name}
              </Text>
              {tv ? <Image systemName="appletv" font="caption2" foregroundStyle="tertiaryLabel" /> : null}
              <Spacer minLength={6} />
              {status.busy
                ? <ProgressView controlSize="small" />
                : (
                  <Text
                    font="footnote"
                    fontWeight="semibold"
                    monospacedDigit
                    contentTransition="numericText"
                    foregroundStyle={toneColor}
                    lineLimit={1}
                    fixedSize
                  >
                    {jitFailed ? t("state.failed") : status.text}
                  </Text>
                )}
            </HStack>
            <ProgressView value={status.days} total={7} progressViewStyle="linear" tint={toneColor} />
          </VStack>
        </HStack>
      </NavigationLink>
    </VStack>
  )
}

function exploreCardText(match: AppMatch): { subtitle: string, meta: string } {
  const { app, source } = match
  const version = releaseOf(app)
  const rawSubtitle = app.subtitle?.trim() ?? ""
  const rawDeveloper = app.developer.trim()
  const sameAs = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

  const distinctSubtitle = rawSubtitle.length > 0 && !sameAs(rawSubtitle, app.name)
    ? rawSubtitle
    : rawDeveloper.length > 0 && !sameAs(rawDeveloper, source.name) && !sameAs(rawDeveloper, app.name)
      ? rawDeveloper
      : null

  if (distinctSubtitle !== null) {
    return { subtitle: distinctSubtitle, meta: `${version.version} · ${source.name}` }
  }
  const size = version.size !== undefined ? ` · ${megabytes(version.size)}` : ""
  return { subtitle: source.name, meta: `${version.version}${size}` }
}

function ExploreCard({ match, locked, namespace }: { match: AppMatch, locked: boolean, namespace: NamespaceID }) {
  const { app, source } = match
  const scheme = useColorScheme()
  const mode: "light" | "dark" = scheme === "dark" ? "dark" : "light"
  const version = releaseOf(app)
  const palette = usePalette(app.tint)
  const wash = tintWash(app.tint, mode, { peak: mode === "dark" ? 0.2 : 0.12, mid: mode === "dark" ? 0.06 : 0.03, diagonal: true })
  const strokeColor: Color = tintRgba(app.tint, mode === "dark" ? 0.32 : 0.22, mode) ?? "separator"
  const accent: Color = palette.fill === "label" ? "systemBlue" : palette.fill
  const ink: Color = palette.fill === "label" ? "white" : palette.onFill
  const zoomId = `explore:${source.url}|${app.id}`
  const { subtitle, meta } = exploreCardText(match)

  return (
    <VStack
      alignment="leading"
      spacing={14}
      padding={16}
      frame={{ width: EXPLORE_CARD_WIDTH, alignment: "leading" }}
      background={
        <ZStack clipShape={{ type: "rect", cornerRadius: 24, style: "continuous" }}>
          <RoundedRectangle cornerRadius={24} style="continuous" fill="secondarySystemGroupedBackground" />
          {wash !== null ? <RoundedRectangle cornerRadius={24} style="continuous" fill={wash} /> : null}
        </ZStack>
      }
      overlay={<RoundedRectangle cornerRadius={24} style="continuous" stroke={{ shapeStyle: strokeColor, strokeStyle: { lineWidth: 0.5 } }} opacity={0.55} />}
      matchedTransitionSource={{ id: zoomId, namespace }}
    >
      <NavigationLink destination={<AppDetail app={app} sourceName={source.name} zoom={{ id: zoomId, namespace }} />}>
        <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
          <AppIcon url={app.iconURL} name={app.name} size={52} ribbon={app.beta ? "Beta" : undefined} />
          <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <Text font="headline" fontWeight="bold" kerning={-0.2} foregroundStyle="label" lineLimit={1} minScaleFactor={0.85}>
              {app.name}
            </Text>
            <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1}>
              {subtitle}
            </Text>
          </VStack>
        </HStack>
      </NavigationLink>
      <HStack spacing={10} alignment="center">
        <NavigationLink destination={<AppDetail app={app} sourceName={source.name} zoom={{ id: zoomId, namespace }} />}>
          <Text
            font="caption"
            fontWeight="medium"
            monospacedDigit
            foregroundStyle="secondaryLabel"
            lineLimit={1}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            contentShape="rect"
          >
            {meta}
          </Text>
        </NavigationLink>
        <GlassButton
          title={t("detail.install")}
          prominent
          solid
          size="small"
          accent={accent}
          ink={ink}
          locked={locked}
          action={() => runPresenter.prepare(app, version)}
        />
      </HStack>
    </VStack>
  )
}

function EmptyBrowseCard({ onBrowse }: { onBrowse: () => void }) {
  return (
    <VStack
      spacing={12}
      padding={{ horizontal: 16, vertical: 22 }}
      frame={{ maxWidth: "infinity" }}
      background={<RoundedRectangle cornerRadius={22} style="continuous" fill="secondarySystemGroupedBackground" />}
      overlay={<RoundedRectangle cornerRadius={22} style="continuous" stroke={{ shapeStyle: "separator", strokeStyle: { lineWidth: 0.5 } }} opacity={0.45} />}
    >
      <Menu
        label={
          <HStack spacing={8}>
            <Image systemName="plus.circle.fill" font="title3" foregroundStyle="systemBlue" />
            <Text font="headline" foregroundStyle="label">{t("sources.add")}</Text>
          </HStack>
        }
      >
        <AddSourceItems onBrowse={onBrowse} />
      </Menu>
    </VStack>
  )
}

export function HomePage() {
  const dismiss = Navigation.useDismiss()
  useLiveTick()
  useSources()
  const route = useObservable<Route>({ page: "settings" })
  const pushed = useObservable(false)
  const go = (next: Route): void => {
    route.setValue(next)
    pushed.setValue(true)
  }

  useEffect(() => { void refreshStaleSources() }, [])
  useEffect(() => {
    const timer: number = setTimeout(warmPages, 300)
    return () => { clearTimeout(timer) }
  }, [])

  const sources = targetSources()
  const shelf = shelfOf(sources, SHOWN_APPS, Date.now())
  const featured = shelf.featured !== null && shelf.featured.source.url !== SIGNET_SOURCE_URL
    ? shelf.featured
    : shelf.shown.find(match => match.source.url !== SIGNET_SOURCE_URL) ?? null
  const featuredKey = featured === null ? null : `${featured.source.url}|${featured.app.id}`
  const exploreMatches = featured === null
    ? shelf.shown
    : [featured, ...shelf.shown.filter(match => `${match.source.url}|${match.app.id}` !== featuredKey)]
  const installed = soonestFirst(installedEntries())
  const shownInstalled = installed.slice(0, SHOWN_INSTALLED)
  const owned = refreshableKeys()
  const signInAlert = needsSignIn()
  const pairAlert = !signInAlert && needsPairing()
  const alertKey = signInAlert ? "signIn" : pairAlert ? "pair" : "none"
  const glass = liquidGlassAvailable()
  const account = engine.savedAccount
  const locked: boolean = engine.inRun
  const installLocked: boolean = locked || engine.installBlocked
  const refreshing = engine.isRefreshing

  return (
    <NamespaceReader>
      {namespace => (
        <NavigationStack>
          <ScrollView
            navigationTitle=""
            navigationBarTitleDisplayMode="inline"
            refreshable={refreshSources}
            sensoryFeedback={{ trigger: engine.tvTargetUdid ?? "", feedback: "selection" }}
            background={<Rectangle fill="systemGroupedBackground" ignoresSafeArea />}
            safeAreaInset={{
              bottom: {
                content: <Dock hasApps={shelf.total > 0} onSearch={() => go({ page: "search" })} onBrowse={() => go({ page: "directory" })} />,
              },
            }}
            navigationDestination={{
              isPresented: pushed.value === true,
              onChanged: (open: boolean) => pushed.setValue(open),
              content: (
                <RoutePage
                  route={route.value ?? { page: "settings" }}
                  onTvPaired={record => {
                    engine.setTvTargetUdid(record.udid)
                    pushed.setValue(false)
                  }}
                />
              ),
            }}
            toolbar={
              <Toolbar>
                <ToolbarItem placement="topBarLeading">
                  <Button title={t("button.close")} systemImage="xmark" action={dismiss} />
                </ToolbarItem>
                <ToolbarItem placement="topBarLeading" {...(glass ? { sharedBackgroundVisibility: "hidden" as const } : {})}>
                  <Text font="title2" fontWeight="bold" fixedSize>{t("app.title")}</Text>
                </ToolbarItem>
                <ToolbarItem placement="topBarTrailing">
                  <DeviceMenu onAddTv={() => go({ page: "appleTv" })} />
                </ToolbarItem>
                {glass ? <ToolbarSpacer sizing="fixed" placement="topBarTrailing" /> : null}
                <ToolbarItem placement="topBarTrailing">
                  <Button title={t("button.settings")} systemImage="gearshape" action={() => go({ page: "settings" })} />
                </ToolbarItem>
              </Toolbar>
            }
          >
            <VStack alignment="leading" spacing={0} padding={{ top: 8, bottom: 28 }} animation={{ animation: SETTLE, value: alertKey }}>
              <VStack alignment="leading" spacing={0} padding={{ horizontal: EDGE }}>
                {signInAlert
                  ? (
                    <VStack padding={{ bottom: 14 }}>
                      <AlertStrip
                        symbol="person.crop.circle.badge.exclamationmark"
                        title={t(account === null ? "home.notSignedIn" : "home.signInExpired")}
                        subtitle={account ?? "Apple ID"}
                        actionTitle={t("stage.signin")}
                        busy={engine.accountBusy}
                        locked={locked}
                        onAction={() => { void (account === null ? signInWithNewAccount() : signInWithAccount(account)) }}
                      />
                    </VStack>
                  )
                  : pairAlert
                    ? (
                      <VStack padding={{ bottom: 14 }}>
                        <AlertStrip
                          symbol="iphone.badge.exclamationmark"
                          title={t("tool.status.notPaired")}
                          subtitle={t("tool.pairing")}
                          actionTitle={t("pairing.generate")}
                          locked={locked}
                          onAction={() => go({ page: "pairing" })}
                        />
                      </VStack>
                    )
                    : null}

                <GlassGroup spacing={10}>
                  <HStack spacing={10}>
                    <ActionTile
                      symbol="folder.fill"
                      title={t("install.import")}
                      accent="systemBlue"
                      locked={installLocked}
                      action={() => { void ipaImporter.pickFile() }}
                    />
                    <ActionTile
                      symbol="link"
                      title={t("home.import.url")}
                      accent="systemIndigo"
                      locked={installLocked}
                      action={() => { void ipaImporter.enterAddress() }}
                    />
                  </HStack>
                </GlassGroup>
              </VStack>

              {shownInstalled.length > 0
                ? (
                  <VStack alignment="leading" spacing={0} padding={{ horizontal: EDGE }}>
                    <InstalledSectionHeader
                      count={installed.length}
                      refreshing={refreshing}
                      canRefreshAll={owned.size > 0 && !locked}
                      onRefreshAll={() => {
                        if (refreshing) engine.cancelRefresh()
                        else void engine.refreshAll()
                      }}
                    />
                    <VStack
                      spacing={0}
                      background={<RoundedRectangle cornerRadius={24} style="continuous" fill="secondarySystemGroupedBackground" />}
                      overlay={<RoundedRectangle cornerRadius={24} style="continuous" stroke={{ shapeStyle: "separator", strokeStyle: { lineWidth: 0.5 } }} opacity={0.45} />}
                    >
                      {shownInstalled.map((entry, index) => (
                        <VStack key={entry.key} spacing={0}>
                          {index > 0 ? <VStack padding={{ leading: 70 }}><Hairline /></VStack> : null}
                          <InstalledRow entry={entry} owned={owned.has(entry.key)} namespace={namespace} />
                        </VStack>
                      ))}
                    </VStack>
                  </VStack>
                )
                : null}

              <VStack alignment="leading" spacing={0}>
                <VStack padding={{ horizontal: EDGE }}>
                  <BrowseSectionHeader total={shelf.total} onBrowse={() => go({ page: "directory" })} />
                </VStack>
                {exploreMatches.length === 0
                  ? (
                    <VStack padding={{ horizontal: EDGE }}>
                      <EmptyBrowseCard onBrowse={() => go({ page: "directory" })} />
                    </VStack>
                  )
                  : (
                    <ScrollView
                      axes="horizontal"
                      scrollIndicator="hidden"
                      scrollTargetBehavior="viewAligned"
                      contentMargins={{ edges: "horizontal", insets: EDGE }}
                    >
                      <HStack spacing={12} scrollTargetLayout>
                        {exploreMatches.map(match => (
                          <ExploreCard
                            key={`${match.source.url}|${match.app.id}`}
                            match={match}
                            locked={installLocked}
                            namespace={namespace}
                          />
                        ))}
                      </HStack>
                    </ScrollView>
                  )}
              </VStack>
            </VStack>
          </ScrollView>
        </NavigationStack>
      )}
    </NamespaceReader>
  )
}
