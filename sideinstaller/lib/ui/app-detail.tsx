import {
  Button, HStack, Image, LazyVStack, Rectangle, RoundedRectangle, ScrollView, Spacer, Text, VStack, useColorScheme, useState,
} from "scripting"
import { t } from "../i18n"
import type { SourceApp, SourceVersion } from "../sources"
import { AppIcon, Caption, EDGE, Hairline, WideButton, megabytes, paletteOf, shortDate, tintWash, type Palette } from "./design"
import { engine, useLiveTick } from "./engine"
import { usePage } from "./paging"
import { runPresenter } from "./run-presenter"
import { RunBar } from "./run-screen"

const ICON_SIZE = 104
const VERSIONS_PAGE = 30
const DESCRIPTION_LINES = 3
const LINE_UNITS = 38

function Header({ app, sourceName, palette, onInstall, installing, locked }: {
  app: SourceApp
  sourceName: string
  palette: Palette
  installing: boolean
  locked: boolean
  onInstall: () => void
}) {
  return (
    <VStack
      alignment="leading"
      spacing={18}
      padding={{ horizontal: EDGE, top: 8, bottom: 24 }}
    >
      <HStack alignment="top" spacing={16}>
        <AppIcon url={app.iconURL} name={app.name} size={ICON_SIZE} ribbon={app.beta ? "Beta" : undefined} />
        <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", minHeight: ICON_SIZE, alignment: "topLeading" }}>
          <Text font="title" fontWeight="bold" kerning={-0.5} lineLimit={2} minScaleFactor={0.8}>{app.name}</Text>
          <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1}>{app.developer.length > 0 ? app.developer : sourceName}</Text>
        </VStack>
      </HStack>
      <WideButton
        title={installing ? t("detail.installing") : t("detail.install")}
        palette={palette}
        disabled={locked}
        busy={installing}
        action={onInstall}
      />
    </VStack>
  )
}

function Fact({ label, value }: { label: string, value: string }) {
  return (
    <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>{label}</Text>
      <Text font="subheadline" fontWeight="semibold" monospacedDigit lineLimit={1} minScaleFactor={0.75} truncationMode="middle">{value}</Text>
    </VStack>
  )
}

function Facts({ version }: { version: SourceVersion }) {
  const items: [string, string][] = [
    [t("detail.version"), version.version],
    [t("detail.size"), megabytes(version.size)],
    [t("detail.updated"), shortDate(version.date)],
  ]
  if (version.minOSVersion !== undefined) items.push([t("detail.requires"), `iOS ${version.minOSVersion}`])
  return (
    <VStack spacing={0} padding={{ horizontal: EDGE }}>
      <Hairline />
      <HStack alignment="top" spacing={12} padding={{ vertical: 14 }}>
        {items.map(([label, value], index) => <Fact key={index} label={label} value={value} />)}
      </HStack>
      <Hairline />
    </VStack>
  )
}

function shotRatio(shot: { width?: number, height?: number }): number {
  return shot.width !== undefined && shot.height !== undefined && shot.height > 0 ? shot.width / shot.height : 0.4615
}

function Screenshots({ app }: { app: SourceApp }) {
  if (app.screenshots.length === 0) return null
  const height = shotRatio(app.screenshots[0]) > 1 ? 180 : 320
  return (
    <ScrollView
      axes="horizontal"
      scrollIndicator="hidden"
      scrollTargetBehavior="viewAligned"
      contentMargins={{ edges: "horizontal", insets: EDGE }}
      padding={{ top: 20 }}
    >
      <HStack spacing={12} scrollTargetLayout>
        {app.screenshots.map(shot => {
          const width = Math.round(height * shotRatio(shot))
          return (
            <Image
              key={shot.url}
              imageUrl={shot.url}
              placeholder={<Rectangle fill="secondarySystemFill" frame={{ width, height }} />}
              resizable
              scaleToFill
              frame={{ width, height }}
              clipShape={{ type: "rect", cornerRadius: 18, style: "continuous" }}
              overlay={<RoundedRectangle cornerRadius={18} style="continuous" stroke={{ shapeStyle: "separator", strokeStyle: { lineWidth: 0.5 } }} opacity={0.35} />}
            />
          )
        })}
      </HStack>
    </ScrollView>
  )
}

function overflows(text: string): boolean {
  let lines = 0
  for (const line of text.split("\n")) {
    let units = 0
    for (const character of line) units += character.charCodeAt(0) >= 0x2e80 ? 2 : 1
    lines += Math.max(1, Math.ceil(units / LINE_UNITS))
    if (lines > DESCRIPTION_LINES) return true
  }
  return false
}

function Description({ text, palette }: { text: string, palette: Palette }) {
  const [expanded, setExpanded] = useState(false)
  const overflowing = overflows(text)
  const collapsed = !expanded && overflowing
  return (
    <VStack alignment="leading" spacing={8} padding={{ horizontal: EDGE, top: 28 }}>
      <Text font="body" lineLimit={collapsed ? DESCRIPTION_LINES : undefined} lineSpacing={3}>{text}</Text>
      {overflowing
        ? (
          <Button action={() => setExpanded(!expanded)} buttonStyle="plain">
            <Text font="subheadline" fontWeight="semibold" foregroundStyle={palette.text} frame={{ maxWidth: "infinity", alignment: "trailing" }}>
              {expanded ? t("detail.less") : t("detail.more")}
            </Text>
          </Button>
        )
        : null}
    </VStack>
  )
}

function sharedVersions(versions: SourceVersion[]): Set<string> {
  const seen = new Set<string>()
  const shared = new Set<string>()
  for (const { version } of versions) {
    if (seen.has(version)) shared.add(version)
    seen.add(version)
  }
  return shared
}

function VersionRow({ app, version, notes, palette, locked, onInstall }: {
  app: SourceApp
  version: SourceVersion
  notes?: string
  palette: Palette
  locked: boolean
  onInstall: (version: SourceVersion) => void
}) {
  return (
    <HStack spacing={12} padding={{ vertical: 13 }}>
      <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <HStack spacing={12}>
          <Text font="body" fontWeight="semibold" monospacedDigit lineLimit={1}>{version.version}</Text>
          <Spacer />
          <Caption>{`${shortDate(version.date)} · ${megabytes(version.size)}`}</Caption>
        </HStack>
        {notes !== undefined
          ? <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={2} multilineTextAlignment="leading">{notes}</Text>
          : null}
      </VStack>
      <Button action={() => onInstall(version)} buttonStyle="plain" disabled={locked}>
        <Image systemName="arrow.down.circle" font="title2" foregroundStyle={palette.text} opacity={locked ? 0.35 : 1} accessibilityLabel={`${t("detail.install")} ${app.name} ${version.version}`} />
      </Button>
    </HStack>
  )
}

function OtherVersions({ app, palette, locked, onInstall }: {
  app: SourceApp
  palette: Palette
  locked: boolean
  onInstall: (version: SourceVersion) => void
}) {
  const { shown, more } = usePage(app.versions.slice(1), VERSIONS_PAGE)
  const shared = sharedVersions(app.versions)
  if (shown.length === 0) return null
  return (
    <VStack alignment="leading" spacing={0} padding={{ horizontal: EDGE, top: 40 }}>
      <Text font="title3" fontWeight="bold" kerning={-0.3} padding={{ bottom: 4 }}>{t("detail.otherVersions")}</Text>
      <LazyVStack spacing={0}>
        {shown.map((version, index) => (
          <VStack key={`${version.version}|${index}`} spacing={0}>
            {index > 0 ? <Hairline /> : null}
            <VersionRow
              app={app}
              version={version}
              notes={shared.has(version.version) ? version.notes?.replace(/\s+/g, " ") : undefined}
              palette={palette}
              locked={locked}
              onInstall={onInstall}
            />
          </VStack>
        ))}
        {more}
      </LazyVStack>
    </VStack>
  )
}

export function AppDetail({ app, sourceName, zoom }: {
  app: SourceApp
  sourceName: string
  zoom?: { id: string, namespace: NamespaceID }
}) {
  useLiveTick()
  const scheme = useColorScheme()
  const mode: "light" | "dark" = scheme === "dark" ? "dark" : "light"
  const palette = paletteOf(app.tint, mode)
  const wash = tintWash(app.tint, mode, { peak: mode === "dark" ? 0.24 : 0.16, mid: mode === "dark" ? 0.08 : 0.04 })
  const latest = app.versions[0]
  const running = engine.inRun

  return (
    <ScrollView
      navigationTitle=""
      navigationBarTitleDisplayMode="inline"
      navigationTransition={zoom !== undefined ? { type: "zoom", sourceID: zoom.id, namespace: zoom.namespace } : undefined}
      tint={palette.text}
      background={
        <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "top" }} ignoresSafeArea={{ edges: "top" }}>
          {wash !== null ? <Rectangle fill={wash} frame={{ maxWidth: "infinity", height: 300 }} /> : null}
        </VStack>
      }
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
    >
      <VStack alignment="leading" spacing={0} padding={{ bottom: 48 }}>
        <Header
          app={app}
          sourceName={sourceName}
          palette={palette}
          installing={running && engine.sourceTarget?.name === app.name}
          locked={running || engine.installBlocked}
          onInstall={() => runPresenter.prepare(app, latest)}
        />
        <Facts version={latest} />
        <Screenshots app={app} />
        {app.description !== undefined ? <Description text={app.description} palette={palette} /> : null}
        <OtherVersions app={app} palette={palette} locked={running || engine.installBlocked} onInstall={version => runPresenter.prepare(app, version)} />
      </VStack>
    </ScrollView>
  )
}
