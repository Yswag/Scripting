import {
  Button, HStack, Image, Navigation, NavigationLink, NavigationStack, ScrollView, Spacer, Text, Toolbar,
  ToolbarItem, VStack, type VirtualNode,
} from "scripting"
import { t } from "../i18n"
import { CertsPage } from "./certs"
import { certificates, useCertificates } from "./cert-manager"
import { DeveloperImagePage } from "./ddi"
import { developerImage, megabytes, useDeveloperImage } from "./ddi-manager"
import { Caption, Hairline, MARGIN } from "./design"
import { EntitlementsPage } from "./entitlements"
import { entitlements, useEntitlements } from "./entitlement-manager"
import { engine, useLiveTick } from "./engine"
import { RunBar } from "./home"
import { PairingPage } from "./pairing"
import { useTvRecords } from "./tv-records"

interface ToolEntry {
  key: string
  title: string
  status: string
  warn: boolean
  destination: VirtualNode
}

function ToolRow({ index, entry }: { index: number, entry: ToolEntry }) {
  return (
    <NavigationLink destination={entry.destination}>
      <HStack alignment="firstTextBaseline" spacing={18} padding={{ vertical: 20 }} contentShape="rect">
        <Text font={15} fontDesign="monospaced" fontWeight="medium" foregroundStyle="tertiaryLabel">
          {String(index + 1).padStart(2, "0")}
        </Text>
        <VStack alignment="leading" spacing={5}>
          <Text font={24} fontWeight="semibold" kerning={-0.5} foregroundStyle="label" lineLimit={1}>{entry.title}</Text>
          <Caption color={entry.warn ? "systemOrange" : "secondaryLabel"} verbatim>{entry.status}</Caption>
        </VStack>
        <Spacer />
        <Image systemName="arrow.up.right" font="body" fontWeight="medium" foregroundStyle="tertiaryLabel" />
      </HStack>
    </NavigationLink>
  )
}

function pairingStatus(phone: string | null, tvs: string[]): string {
  const tv: string = tvs.length === 0
    ? t("tool.status.tvNotPaired")
    : tvs.length === 1 ? tvs[0] : t("tool.status.tvCount", { count: tvs.length })
  return `${phone ?? t("tool.status.phoneNotPaired")} · ${tv}`
}

export function ToolsPage({ onSettings, onShowInstall }: { onSettings: () => void, onShowInstall: () => void }) {
  const dismiss = Navigation.useDismiss()
  useLiveTick()
  useCertificates()
  useEntitlements()
  useDeveloperImage()

  const paired = engine.pairedDevice
  const tvs = useTvRecords()
  const image = developerImage.state
  const entries: ToolEntry[] = [
    {
      key: "pairing",
      title: t("tool.pairing"),
      status: pairingStatus(paired?.name ?? null, tvs.map(record => record.name)),
      warn: paired === null && tvs.length === 0,
      destination: <PairingPage />,
    },
    {
      key: "certs",
      title: t("tool.certificates"),
      status: certificates.loaded ? t("tool.status.certs", { count: certificates.certs.length }) : t("tool.status.notLoaded"),
      warn: certificates.certs.some(row => row.expired),
      destination: <CertsPage />,
    },
    {
      key: "entitlements",
      title: t("tool.entitlements"),
      status: entitlements.loaded ? t("tool.status.appIds", { count: entitlements.apps.length }) : t("tool.status.notLoaded"),
      warn: false,
      destination: <EntitlementsPage />,
    },
    {
      key: "ddi",
      title: t("settings.ddi"),
      status: image.busy
        ? t("tool.status.ddiDownloading", { percent: Math.round((image.progress ?? 0) * 100) })
        : image.ready ? t("tool.status.ddiReady", { size: megabytes(image.bytes) }) : t("tool.status.ddiMissing"),
      warn: !image.ready,
      destination: <DeveloperImagePage />,
    },
  ]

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
          <Caption>{t("app.title")}</Caption>
          <Text font={42} fontWeight="bold" kerning={-1.2} padding={{ top: 10, bottom: 26 }}>{t("tab.tools")}</Text>
          <Hairline />
          {entries.map((entry, index) => (
            <VStack key={entry.key} spacing={0}>
              {index > 0 ? <Hairline /> : null}
              <ToolRow index={index} entry={entry} />
            </VStack>
          ))}
          <Hairline />
        </VStack>
      </ScrollView>
    </NavigationStack>
  )
}
