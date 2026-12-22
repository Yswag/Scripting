import { HStack, LazyVStack, NavigationLink, ScrollView, Text, VStack, useState } from "scripting"
import { t } from "../i18n"
import type { SourceApp } from "../sources"
import { AppDetail } from "./app-detail"
import { AppIcon, Caption, EDGE, EmptyState, Hairline } from "./design"
import { RunBar } from "./home"
import { usePage } from "./paging"
import { sourceLibrary, useSources } from "./source-manager"

const APPS_PAGE = 40

function AppRow({ app, sourceName, labelled, onInstall }: {
  app: SourceApp
  sourceName: string
  labelled: boolean
  onInstall: () => void
}) {
  return (
    <NavigationLink destination={<AppDetail app={app} sourceName={sourceName} onInstall={onInstall} />}>
      <HStack spacing={14} padding={{ vertical: 12 }} contentShape="rect">
        <AppIcon url={app.iconURL} name={app.name} size={52} badge={app.beta ? "Beta" : undefined} />
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="body" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{app.name}</Text>
          <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1}>{app.subtitle ?? app.developer}</Text>
          {labelled ? <Caption>{sourceName}</Caption> : null}
        </VStack>
      </HStack>
    </NavigationLink>
  )
}

export function AppList({ query, url, onInstall }: { query: string, url?: string, onInstall: () => void }) {
  useSources()
  const matches = sourceLibrary().search(query, url)
  const { shown, more } = usePage(matches, APPS_PAGE)
  if (matches.length === 0) return <EmptyState systemImage="magnifyingglass" title={t("sources.noResults")} />
  return (
    <LazyVStack spacing={0} padding={{ horizontal: EDGE, bottom: 40 }}>
      {shown.map(({ app, source }, index) => (
        <VStack key={`${source.url}|${app.id}`} spacing={0}>
          {index > 0 ? <Hairline /> : null}
          <AppRow app={app} sourceName={source.name} labelled={url === undefined} onInstall={onInstall} />
        </VStack>
      ))}
      {more}
    </LazyVStack>
  )
}

export function SourceAppsPage({ url, name, onInstall }: { url: string, name: string, onInstall: () => void }) {
  const [query, setQuery] = useState("")
  return (
    <ScrollView
      navigationTitle={name}
      navigationBarTitleDisplayMode="inline"
      searchable={{ value: query, onChanged: setQuery, prompt: t("sources.search"), placement: "navigationBarDrawerAlwaysDisplay" }}
      refreshable={async () => { await sourceLibrary().refresh(url) }}
      safeAreaInset={{ bottom: { content: <RunBar onOpen={onInstall} /> } }}
    >
      <AppList key={query} query={query} url={url} onInstall={onInstall} />
    </ScrollView>
  )
}
