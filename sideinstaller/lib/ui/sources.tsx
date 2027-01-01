import {
  Button, HStack, Image, List, Menu, NavigationLink, Rectangle, Script, Section, Spacer, Text, Toggle, Toolbar, ToolbarItem, VStack,
  ZStack, useObservable, type Color,
} from "scripting"
import { t } from "../i18n"
import type { SourceEntry } from "../sources"
import { AddSourceItems } from "./add-source"
import { AppIcon, squircle } from "./design"
import { RunBar } from "./run-screen"
import { refreshSources } from "./shelf"
import { SourceAppsPage } from "./source-apps"
import { SourceDirectoryPage } from "./source-directory"
import { signetSource, sourceLibrary, useSources } from "./source-manager"

const ICON = 32

function SignetIcon() {
  const { icon, color } = Script.metadata
  return (
    <ZStack frame={{ width: ICON, height: ICON }} background={<Rectangle fill={color as Color} />} clipShape={squircle(ICON)}>
      <Image systemName={icon} font={ICON * 0.5} foregroundStyle="white" />
    </ZStack>
  )
}

function host(url: string): string {
  return url.replace(/^https?:\/\//, "").split("/")[0]
}

async function removeSource(url: string, name: string): Promise<void> {
  const confirmed = await Dialog.confirm({
    title: t("sources.remove"),
    message: name,
    confirmLabel: t("sources.remove"),
  })
  if (confirmed) sourceLibrary().remove(url)
}

function SourceRow({ entry }: { entry: SourceEntry }) {
  const { url, source, loading } = entry
  const name = source?.name ?? host(url)
  const icon = source?.iconURL ?? source?.apps.find(app => app.iconURL !== undefined)?.iconURL
  const label = (
    <HStack spacing={12}>
      <AppIcon url={icon} name={name} size={ICON} />
      <Text foregroundStyle="label" lineLimit={1}>{name}</Text>
      <Spacer />
      <Text font="subheadline" monospacedDigit foregroundStyle={source === null && !loading ? "systemOrange" : "secondaryLabel"}>
        {loading ? "···" : source === null ? t("sources.unavailable") : `${source.apps.length}`}
      </Text>
    </HStack>
  )
  return (
    <VStack
      trailingSwipeActions={{
        allowsFullSwipe: false,
        actions: [<Button title={t("sources.remove")} systemImage="trash" tint="systemRed" action={() => { void removeSource(url, name) }} />],
      }}
      contextMenu={{
        menuItems: (
          <VStack>
            <Button title={t("sources.refresh")} systemImage="arrow.clockwise" action={() => { void sourceLibrary().refresh(url) }} />
            <Button title={t("sources.remove")} systemImage="trash" role="destructive" action={() => { void removeSource(url, name) }} />
          </VStack>
        ),
      }}
    >
      {source === null ? label : <NavigationLink destination={<SourceAppsPage url={url} name={name} />}>{label}</NavigationLink>}
    </VStack>
  )
}

export function SourcesPage() {
  useSources()
  const browsing = useObservable(false)
  const signet = signetSource()
  const entries = sourceLibrary().list
  return (
    <List
      listStyle="insetGroup"
      navigationTitle={t("sources.title")}
      navigationBarTitleDisplayMode="inline"
      refreshable={refreshSources}
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
      navigationDestination={{
        isPresented: browsing.value === true,
        onChanged: (open: boolean) => browsing.setValue(open),
        content: <SourceDirectoryPage />,
      }}
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarTrailing">
            <Menu title={t("sources.add")} systemImage="plus">
              <AddSourceItems onBrowse={() => browsing.setValue(true)} />
            </Menu>
          </ToolbarItem>
        </Toolbar>
      }
    >
      <Section>
        <Toggle value={!signet.hidden} onChanged={(shown: boolean) => signet.setHidden(!shown)}>
          <HStack spacing={12}>
            <SignetIcon />
            <Text foregroundStyle="label">{signet.source.name}</Text>
          </HStack>
        </Toggle>
      </Section>
      {entries.length === 0 ? null : <Section>{entries.map(entry => <SourceRow key={entry.url} entry={entry} />)}</Section>}
    </List>
  )
}
