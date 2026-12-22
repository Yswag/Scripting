import {
  Button, HStack, Image, LazyHStack, Menu, Navigation, NavigationLink, NavigationStack, Rectangle, ScrollView, Spacer, Text,
  Toolbar, ToolbarItem, VStack, ZStack, useEffect, useState,
} from "scripting"
import { t } from "../i18n"
import type { SourceApp, SourceEntry } from "../sources"
import { AppDetail } from "./app-detail"
import { AppIcon, Caption, EDGE, EmptyState, squircle } from "./design"
import { engine } from "./engine"
import { RunBar } from "./home"
import { AppList, SourceAppsPage } from "./source-apps"
import { SourceDirectoryPage } from "./source-directory"
import { DIRECTORY_NAME, sourceErrorText, sourceLibrary, useSources } from "./source-manager"

type Install = () => void

const SHELF_COUNT = 10
const TILE = 76

interface ShelfSource {
  url: string
  name: string
  iconURL?: string
  count: number | null
  loading: boolean
}

async function addSource(): Promise<void> {
  const input = await Dialog.prompt({
    title: t("sources.add"),
    placeholder: t("sources.addPrompt"),
    keyboardType: "URL",
  })
  if (typeof input !== "string" || input.trim().length === 0) return
  try {
    await sourceLibrary().add(input)
  } catch (error) {
    await Dialog.alert({ title: t("sources.add"), message: sourceErrorText(error) })
  }
}

async function removeSource(source: ShelfSource): Promise<void> {
  const confirmed = await Dialog.confirm({
    title: t("sources.remove"),
    message: source.name,
    confirmLabel: t("sources.remove"),
  })
  if (confirmed) sourceLibrary().remove(source.url)
}

function host(url: string): string {
  return url.replace(/^https?:\/\//, "").split("/")[0]
}

function shelfSourceOf({ url, source, loading }: SourceEntry): ShelfSource {
  return {
    url,
    name: source?.name ?? host(url),
    iconURL: source?.iconURL ?? source?.apps.find(app => app.iconURL !== undefined)?.iconURL,
    count: source?.apps.length ?? null,
    loading,
  }
}

function grouped(count: number): string {
  return String(count).replace(/\B(?=(\d{3})+$)/g, ",")
}

function HeaderLabel({ source, opens }: { source: ShelfSource, opens: boolean }) {
  return (
    <HStack spacing={10} padding={{ horizontal: EDGE }} contentShape="rect">
      <AppIcon url={source.iconURL} name={source.name} size={28} />
      <Text font="headline" fontWeight="bold" foregroundStyle="label" lineLimit={1}>{source.name}</Text>
      <Spacer minLength={8} />
      {source.loading
        ? <Caption>···</Caption>
        : source.count === null
          ? <Caption color="systemOrange">{t("sources.unavailable")}</Caption>
          : (
            <Text font="subheadline" monospacedDigit foregroundStyle="secondaryLabel" fixedSize accessibilityLabel={t("sources.appCount", { count: source.count })}>
              {grouped(source.count)}
            </Text>
          )}
      {opens ? <Image systemName="chevron.right" font="footnote" fontWeight="semibold" foregroundStyle="tertiaryLabel" /> : null}
    </HStack>
  )
}

function SourceHeader({ source, onInstall }: { source: ShelfSource, onInstall: Install }) {
  const opens = source.count !== null && source.count > 0
  return (
    <VStack
      contextMenu={{
        menuItems: (
          <VStack>
            <Button title={t("sources.refresh")} systemImage="arrow.clockwise" action={() => { void sourceLibrary().refresh(source.url) }} />
            <Button title={t("sources.remove")} systemImage="trash" role="destructive" action={() => { void removeSource(source) }} />
          </VStack>
        ),
      }}
    >
      {opens
        ? (
          <NavigationLink destination={<SourceAppsPage url={source.url} name={source.name} onInstall={onInstall} />}>
            <HeaderLabel source={source} opens />
          </NavigationLink>
        )
        : <HeaderLabel source={source} opens={false} />}
    </VStack>
  )
}

function TileName({ name }: { name: string }) {
  return (
    <Text
      font="caption"
      fontWeight="medium"
      foregroundStyle="label"
      lineLimit={{ max: 2, reservesSpace: true }}
      multilineTextAlignment="leading"
      frame={{ width: TILE, alignment: "leading" }}
    >
      {name}
    </Text>
  )
}

function Tile({ app, sourceName, onInstall }: { app: SourceApp, sourceName: string, onInstall: Install }) {
  return (
    <NavigationLink destination={<AppDetail app={app} sourceName={sourceName} onInstall={onInstall} />}>
      <VStack alignment="leading" spacing={10} frame={{ width: TILE }}>
        <AppIcon url={app.iconURL} name={app.name} size={TILE} badge={app.beta ? "Beta" : undefined} />
        <TileName name={app.name} />
      </VStack>
    </NavigationLink>
  )
}

function MoreTile({ source, count, onInstall }: { source: ShelfSource, count: number, onInstall: Install }) {
  return (
    <NavigationLink destination={<SourceAppsPage url={source.url} name={source.name} onInstall={onInstall} />}>
      <VStack alignment="leading" spacing={10} frame={{ width: TILE }}>
        <ZStack frame={{ width: TILE, height: TILE }} clipShape={squircle(TILE)}>
          <Rectangle fill="tertiarySystemFill" />
          <Text font="subheadline" fontWeight="semibold" monospacedDigit foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.7} padding={{ horizontal: 6 }}>
            {`+${grouped(count)}`}
          </Text>
        </ZStack>
        <TileName name={t("sources.all")} />
      </VStack>
    </NavigationLink>
  )
}

function Shelf({ source, apps, onInstall }: { source: ShelfSource, apps: SourceApp[], onInstall: Install }) {
  const rest = (source.count ?? 0) - apps.length
  return (
    <VStack alignment="leading" spacing={12}>
      <SourceHeader source={source} onInstall={onInstall} />
      {apps.length > 0
        ? (
          <ScrollView axes="horizontal" scrollIndicator="hidden" scrollTargetBehavior="viewAligned" contentMargins={{ edges: "horizontal", insets: EDGE }}>
            <LazyHStack alignment="top" spacing={14} scrollTargetLayout>
              {apps.map(app => <Tile key={app.id} app={app} sourceName={source.name} onInstall={onInstall} />)}
              {rest > 0 ? <MoreTile key="more" source={source} count={rest} onInstall={onInstall} /> : null}
            </LazyHStack>
          </ScrollView>
        )
        : null}
    </VStack>
  )
}

export function SourcesPage({ onSettings, onInstall }: { onSettings: () => void, onInstall: Install }) {
  const dismiss = Navigation.useDismiss()
  useSources()
  const [query, setQuery] = useState("")
  const [browsing, setBrowsing] = useState(false)
  const library = sourceLibrary()
  const entries = library.list

  useEffect(() => {
    if (!engine.isRunning) void library.refreshStale()
  }, [])

  return (
    <NavigationStack>
      <ScrollView
        navigationTitle={t("tab.sources")}
        navigationBarTitleDisplayMode="large"
        searchable={entries.length > 0 ? { value: query, onChanged: setQuery, prompt: t("sources.search") } : undefined}
        refreshable={async () => { await library.refresh() }}
        safeAreaInset={{ bottom: { content: <RunBar onOpen={onInstall} /> } }}
        navigationDestination={{ isPresented: browsing, onChanged: setBrowsing, content: <SourceDirectoryPage /> }}
        toolbar={
          <Toolbar>
            <ToolbarItem placement="topBarLeading">
              <Button title={t("button.close")} systemImage="xmark" action={dismiss} />
            </ToolbarItem>
            <ToolbarItem placement="topBarTrailing">
              <Menu title={t("sources.add")} systemImage="plus">
                <Button title={DIRECTORY_NAME} systemImage="books.vertical" action={() => setBrowsing(true)} />
                <Button title={t("sources.enterURL")} systemImage="link" action={() => { void addSource() }} />
              </Menu>
            </ToolbarItem>
            <ToolbarItem placement="topBarTrailing">
              <Button title={t("button.settings")} systemImage="gearshape" action={onSettings} />
            </ToolbarItem>
          </Toolbar>
        }
      >
        {entries.length === 0
          ? <EmptyState systemImage="square.stack" title={t("sources.empty")} action={{ title: DIRECTORY_NAME, run: () => setBrowsing(true) }} />
          : query.trim().length > 0
            ? <AppList key={query} query={query} onInstall={onInstall} />
            : (
              <VStack alignment="leading" spacing={26} padding={{ top: 12, bottom: 40 }}>
                {entries.map(entry => (
                  <Shelf
                    key={entry.url}
                    source={shelfSourceOf(entry)}
                    apps={entry.source?.apps.slice(0, SHELF_COUNT) ?? []}
                    onInstall={onInstall}
                  />
                ))}
              </VStack>
            )}
      </ScrollView>
    </NavigationStack>
  )
}
