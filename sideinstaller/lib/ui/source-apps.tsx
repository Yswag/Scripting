import { HStack, LazyVStack, NavigationLink, ScrollView, Text, VStack, useObservable, useState } from "scripting"
import { t } from "../i18n"
import { searchApps, type Source, type SourceApp } from "../sources"
import { AppDetail } from "./app-detail"
import { AppIcon, Caption, EDGE, EmptyState, Hairline } from "./design"
import { engine } from "./engine"
import { usePage } from "./paging"
import { RunBar } from "./run-screen"
import { refreshSources, targetSources } from "./shelf"
import { sourceLibrary, useSources } from "./source-manager"

const APPS_PAGE = 40

function AppRow({ app, sourceName, labelled }: { app: SourceApp, sourceName: string, labelled: boolean }) {
  return (
    <NavigationLink destination={<AppDetail app={app} sourceName={sourceName} />}>
      <HStack spacing={14} padding={{ vertical: 12 }} contentShape="rect">
        <AppIcon url={app.iconURL} name={app.name} size={52} ribbon={app.beta ? "Beta" : undefined} />
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="body" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{app.name}</Text>
          <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1}>{app.subtitle ?? app.developer}</Text>
          {labelled ? <Caption>{sourceName}</Caption> : null}
        </VStack>
      </HStack>
    </NavigationLink>
  )
}

function AppList({ sources, query, labelled }: { sources: Source[], query: string, labelled: boolean }) {
  const matches = searchApps(sources, query)
  const { shown, more } = usePage(matches, APPS_PAGE)
  if (matches.length === 0) return <EmptyState systemImage="magnifyingglass" title={t("sources.noResults")} />
  return (
    <LazyVStack spacing={0} padding={{ horizontal: EDGE, bottom: 40 }}>
      {shown.map(({ app, source }, index) => (
        <VStack key={`${source.url}|${app.id}`} spacing={0}>
          {index > 0 ? <Hairline /> : null}
          <AppRow app={app} sourceName={source.name} labelled={labelled} />
        </VStack>
      ))}
      {more}
    </LazyVStack>
  )
}

export function SourceAppsPage({ url, name }: { url: string, name: string }) {
  useSources()
  const [query, setQuery] = useState("")
  const sources = sourceLibrary().list.filter(entry => entry.url === url).flatMap(entry => entry.source ?? [])
  return (
    <ScrollView
      navigationTitle={name}
      navigationBarTitleDisplayMode="inline"
      searchable={{ value: query, onChanged: setQuery, prompt: t("sources.search"), placement: "navigationBarDrawerAlwaysDisplay" }}
      refreshable={async () => { if (!engine.inRun) await sourceLibrary().refresh(url) }}
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
    >
      <AppList key={query} sources={sources} query={query} labelled={false} />
    </ScrollView>
  )
}

export function AllAppsPage({ searching = false }: { searching?: boolean }) {
  useSources()
  const [query, setQuery] = useState("")
  const presented = useObservable(false)
  return (
    <ScrollView
      navigationTitle={t("home.available")}
      navigationBarTitleDisplayMode="inline"
      searchable={{ value: query, onChanged: setQuery, prompt: t("sources.search"), placement: "navigationBarDrawerAlwaysDisplay", presented }}
      onAppear={() => { if (searching && query.length === 0) setTimeout(() => presented.setValue(true), 350) }}
      refreshable={refreshSources}
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
    >
      <AppList key={query} sources={targetSources()} query={query} labelled />
    </ScrollView>
  )
}
