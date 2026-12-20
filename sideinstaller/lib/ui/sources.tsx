import {
  Button, HStack, Image, Navigation, NavigationLink, NavigationStack, Rectangle, ScrollView, Spacer, Text,
  Toolbar, ToolbarItem, VStack, ZStack, useColorScheme, useEffect, useState,
  type Color,
} from "scripting"
import { t } from "../i18n"
import type { Source, SourceApp, SourceEntry, SourceVersion } from "../sources"
import {
  AppIcon, Caption, EmptyState, Hairline, MARGIN, Readout, WideButton, megabytes, paletteOf, shortDate,
} from "./design"
import { engine, useLiveTick } from "./engine"
import { RunBar } from "./home"
import { sourceErrorText, sourceLibrary, targetOf, useSources } from "./source-manager"

type Install = () => void

async function addSource(): Promise<void> {
  const input = await Dialog.prompt({
    title: t("sources.add"),
    placeholder: t("sources.addPrompt"),
    keyboardType: "URL",
  })
  if (input === null || input.trim().length === 0) return
  try {
    await sourceLibrary().add(input)
  } catch (error) {
    await Dialog.alert({ title: t("sources.add"), message: sourceErrorText(error) })
  }
}

async function removeSource(entry: SourceEntry): Promise<void> {
  const confirmed = await Dialog.confirm({
    title: t("sources.remove"),
    message: entry.source?.name ?? entry.url,
    confirmLabel: t("sources.remove"),
  })
  if (confirmed) sourceLibrary().remove(entry.url)
}

function host(url: string): string {
  return url.replace(/^https?:\/\//, "").split("/")[0]
}

function SourceHeader({ entry }: { entry: SourceEntry }) {
  const source = entry.source
  return (
    <HStack
      spacing={10}
      padding={{ horizontal: MARGIN }}
      contentShape="rect"
      contextMenu={{
        menuItems: (
          <VStack>
            <Button title={t("sources.refresh")} systemImage="arrow.clockwise" action={() => { void sourceLibrary().refresh() }} />
            <Button title={t("sources.remove")} systemImage="trash" role="destructive" action={() => { void removeSource(entry) }} />
          </VStack>
        ),
      }}
    >
      <Text font="title3" fontWeight="bold" kerning={-0.3} lineLimit={1}>{source?.name ?? host(entry.url)}</Text>
      <Spacer />
      {entry.loading
        ? <Caption>···</Caption>
        : source === null
          ? <Caption color="systemOrange">{t("sources.unavailable")}</Caption>
          : <Caption>{t("sources.appCount", { count: source.apps.length })}</Caption>}
    </HStack>
  )
}

function Tile({ app, source, onInstall }: { app: SourceApp, source: Source, onInstall: Install }) {
  return (
    <NavigationLink destination={<AppDetail app={app} source={source} onInstall={onInstall} />}>
      <VStack alignment="leading" spacing={0} frame={{ width: 92 }}>
        <AppIcon url={app.iconURL} name={app.name} size={92} badge={app.beta ? "Beta" : undefined} />
        <Text font="subheadline" fontWeight="semibold" foregroundStyle="label" lineLimit={1} padding={{ top: 16 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>{app.name}</Text>
        <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={2} multilineTextAlignment="leading" padding={{ top: 2 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>{app.subtitle ?? app.developer}</Text>
      </VStack>
    </NavigationLink>
  )
}

function Shelf({ entry, onInstall }: { entry: SourceEntry, onInstall: Install }) {
  const source = entry.source
  return (
    <VStack alignment="leading" spacing={14}>
      <SourceHeader entry={entry} />
      {source !== null && source.apps.length > 0
        ? (
          <ScrollView axes="horizontal" scrollIndicator="hidden" contentMargins={{ edges: "horizontal", insets: MARGIN }}>
            <HStack alignment="top" spacing={18}>
              {source.apps.map(app => <Tile key={app.bundleIdentifier} app={app} source={source} onInstall={onInstall} />)}
            </HStack>
          </ScrollView>
        )
        : null}
    </VStack>
  )
}

function ResultRow({ app, source, onInstall }: { app: SourceApp, source: Source, onInstall: Install }) {
  return (
    <NavigationLink destination={<AppDetail app={app} source={source} onInstall={onInstall} />}>
      <HStack spacing={14} padding={{ vertical: 12 }} contentShape="rect">
        <AppIcon url={app.iconURL} name={app.name} size={52} badge={app.beta ? "Beta" : undefined} />
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="body" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{app.name}</Text>
          <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1}>{app.subtitle ?? app.developer}</Text>
          <Caption>{source.name}</Caption>
        </VStack>
      </HStack>
    </NavigationLink>
  )
}

function Results({ query, onInstall }: { query: string, onInstall: Install }) {
  const matches = sourceLibrary().search(query)
  if (matches.length === 0) return <EmptyState systemImage="magnifyingglass" title={t("sources.noResults")} />
  return (
    <VStack spacing={0} padding={{ horizontal: MARGIN }}>
      {matches.map((match, index) => (
        <VStack key={`${match.source.identifier}|${match.app.bundleIdentifier}`} spacing={0}>
          {index > 0 ? <Hairline /> : null}
          <ResultRow app={match.app} source={match.source} onInstall={onInstall} />
        </VStack>
      ))}
    </VStack>
  )
}

export function SourcesPage({ onSettings, onInstall }: { onSettings: () => void, onInstall: Install }) {
  const dismiss = Navigation.useDismiss()
  useSources()
  const [query, setQuery] = useState("")
  const library = sourceLibrary()
  const entries = library.list

  useEffect(() => {
    if (entries.length > 0 && !engine.isRunning) void library.refresh()
  }, [])

  return (
    <NavigationStack>
      <ScrollView
        navigationTitle={t("tab.sources")}
        navigationBarTitleDisplayMode="large"
        searchable={entries.length > 0 ? { value: query, onChanged: setQuery, prompt: t("sources.search") } : undefined}
        refreshable={async () => { await library.refresh() }}
        safeAreaInset={{ bottom: { content: <RunBar onOpen={onInstall} /> } }}
        toolbar={
          <Toolbar>
            <ToolbarItem placement="topBarLeading">
              <Button title={t("button.close")} systemImage="xmark" action={dismiss} />
            </ToolbarItem>
            <ToolbarItem placement="topBarTrailing">
              <Button title={t("sources.add")} systemImage="plus" action={() => { void addSource() }} />
            </ToolbarItem>
            <ToolbarItem placement="topBarTrailing">
              <Button title={t("button.settings")} systemImage="gearshape" action={onSettings} />
            </ToolbarItem>
          </Toolbar>
        }
      >
        {entries.length === 0
          ? <EmptyState systemImage="square.stack" title={t("sources.empty")} action={{ title: t("sources.add"), run: () => { void addSource() } }} />
          : query.trim().length > 0
            ? <Results query={query} onInstall={onInstall} />
            : (
              <VStack alignment="leading" spacing={28} padding={{ top: 8, bottom: 40 }}>
                {entries.map((entry, index) => (
                  <VStack key={entry.url} alignment="leading" spacing={28}>
                    {index > 0 ? <Hairline /> : null}
                    <Shelf entry={entry} onInstall={onInstall} />
                  </VStack>
                ))}
              </VStack>
            )}
      </ScrollView>
    </NavigationStack>
  )
}

function Screenshots({ app }: { app: SourceApp }) {
  if (app.screenshots.length === 0) return null
  return (
    <ScrollView axes="horizontal" scrollIndicator="hidden" contentMargins={{ edges: "horizontal", insets: MARGIN }} padding={{ top: 24 }}>
      <HStack spacing={12}>
        {app.screenshots.map(shot => {
          const ratio = shot.width !== undefined && shot.height !== undefined ? shot.width / shot.height : 0.4615
          const height = ratio > 1 ? 220 : 424
          const width = Math.round(height * ratio)
          return (
            <Image
              key={shot.url}
              imageUrl={shot.url}
              placeholder={<Rectangle fill="secondarySystemFill" frame={{ width, height }} />}
              resizable
              scaleToFill
              frame={{ width, height }}
              clipShape={{ type: "rect", cornerRadius: 22, style: "continuous" }}
            />
          )
        })}
      </HStack>
    </ScrollView>
  )
}

function VersionRow({ app, version, tint, disabled, onInstall }: {
  app: SourceApp
  version: SourceVersion
  tint: Color
  disabled: boolean
  onInstall: (version: SourceVersion) => void
}) {
  return (
    <HStack padding={{ vertical: 14 }} spacing={12}>
      <VStack alignment="leading" spacing={4}>
        <Text font="body" fontWeight="semibold" monospacedDigit>{version.version}</Text>
        <Caption>{`${shortDate(version.date)}  ·  ${megabytes(version.size)}`}</Caption>
      </VStack>
      <Spacer />
      <Button action={() => onInstall(version)} buttonStyle="plain" disabled={disabled}>
        <Image systemName="arrow.down.circle" font="title2" foregroundStyle={tint} opacity={disabled ? 0.35 : 1} accessibilityLabel={`${t("detail.install")} ${app.name} ${version.version}`} />
      </Button>
    </HStack>
  )
}

export function AppDetail({ app, source, onInstall }: { app: SourceApp, source: Source, onInstall: Install }) {
  useLiveTick()
  const scheme = useColorScheme()
  const palette = paletteOf(app.tint, scheme === "dark" ? "dark" : "light")
  const [expanded, setExpanded] = useState(false)
  const latest = app.versions[0]
  const running = engine.isRunning
  const installingThis = running && engine.sourceTarget?.name === app.name

  const install = (version: SourceVersion) => {
    engine.setSourceTarget(targetOf(app, version))
    onInstall()
    void engine.runAll()
  }

  return (
    <ScrollView navigationTitle="" navigationBarTitleDisplayMode="inline" tint={palette.text}>
      <VStack spacing={0}>
        <ZStack>
          <Rectangle fill={palette.fill} opacity={0.12} ignoresSafeArea={{ edges: "top" }} />
          <VStack spacing={0} padding={{ top: 20, bottom: 30, horizontal: MARGIN }}>
            <AppIcon url={app.iconURL} name={app.name} size={128} badge={app.beta ? "Beta" : undefined} />
            <Text font={30} fontWeight="bold" kerning={-0.8} multilineTextAlignment="center" lineLimit={2} padding={{ top: app.beta ? 26 : 18 }}>{app.name}</Text>
            <Text font="subheadline" foregroundStyle="secondaryLabel" padding={{ top: 3, bottom: 20 }}>{app.developer.length > 0 ? app.developer : source.name}</Text>
            <WideButton
              title={installingThis ? t("detail.installing") : t("detail.install")}
              palette={palette}
              width={220}
              disabled={running}
              action={() => install(latest)}
            />
          </VStack>
        </ZStack>
        <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN }}>
          <Readout cells={[
            { label: t("detail.version"), value: latest.version },
            { label: t("detail.size"), value: megabytes(latest.size) },
            { label: t("detail.requires"), value: latest.minOSVersion !== undefined ? `iOS ${latest.minOSVersion}` : "—" },
          ]} />
        </VStack>
        <Screenshots app={app} />
        <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN, top: 24 }}>
          {app.description !== undefined
            ? (
              <VStack alignment="leading" spacing={6} padding={{ bottom: 10 }}>
                <Text font="body" lineLimit={expanded ? undefined : 3} lineSpacing={3}>{app.description}</Text>
                {expanded ? null : (
                  <Button action={() => setExpanded(true)} buttonStyle="plain">
                    <Text font="subheadline" fontWeight="semibold" foregroundStyle={palette.text}>{t("detail.more")}</Text>
                  </Button>
                )}
              </VStack>
            )
            : null}
          <Text font="title3" fontWeight="bold" kerning={-0.3} padding={{ top: 24, bottom: 4 }}>{t("detail.versions")}</Text>
          {app.versions.map((version, index) => (
            <VStack key={`${version.version}|${index}`} spacing={0}>
              {index > 0 ? <Hairline /> : null}
              <VersionRow app={app} version={version} tint={palette.text} disabled={running} onInstall={install} />
            </VStack>
          ))}
          <Spacer minLength={48} />
        </VStack>
      </VStack>
    </ScrollView>
  )
}
