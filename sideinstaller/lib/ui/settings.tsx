import {
  Button, Circle, HStack, Image, List, NavigationLink, Picker, RoundedRectangle, Script, Section, Spacer, Text, VStack, ZStack,
  useObservable, type Color, type VirtualNode,
} from "scripting"
import type { RefreshScope } from "../apps"
import {
  availableLocales, getLocale, getPreference, localeName, setPreference, t,
  type LocaleId, type LocalePreference,
} from "../i18n"
import { loadPresignedChoice, savePresignedChoice, type PresignedChoice } from "../presigned"
import { AccountSettingsPage } from "./account-settings"
import { certificates, useCertificates } from "./cert-manager"
import { CertsPage } from "./certs"
import { DeveloperImagePage } from "./ddi"
import { developerImage, megabytes, useDeveloperImage } from "./ddi-manager"
import { Caption } from "./design"
import { engine, useLiveTick } from "./engine"
import { entitlements, useEntitlements } from "./entitlement-manager"
import { EntitlementsPage } from "./entitlements"
import { JitAddOnPage } from "./jit-addon"
import { LogPage } from "./log"
import { PairingPage } from "./pairing"
import { RunBar } from "./run-screen"
import { availableSources, useSources } from "./source-manager"
import { SourcesPage } from "./sources"
import { useTvRecords } from "./tv-records"

function SettingRow({ symbol, tone, title, value, warn = false, destination }: {
  symbol: string
  tone: Color
  title: string
  value: string
  warn?: boolean
  destination: VirtualNode
}) {
  return (
    <NavigationLink destination={destination}>
      <HStack spacing={14}>
        <ZStack frame={{ width: 30, height: 30 }} background={<RoundedRectangle cornerRadius={7.5} style="continuous" fill={tone} />}>
          <Image systemName={symbol} font="footnote" fontWeight="semibold" foregroundStyle="white" />
        </ZStack>
        <Text foregroundStyle="label" lineLimit={1} fixedSize>{title}</Text>
        <Spacer />
        {value.length > 0
          ? (
            <Text font="subheadline" monospacedDigit foregroundStyle={warn ? "systemOrange" : "secondaryLabel"} lineLimit={1}>
              {value}
            </Text>
          )
          : null}
      </HStack>
    </NavigationLink>
  )
}

function LanguagePage() {
  useLiveTick()
  const current = getPreference()
  const options: { id: LocalePreference, label: string }[] = [
    { id: "system", label: t("language.system", { name: localeName(getLocale()) }) },
    ...availableLocales.map((id: LocaleId) => ({ id, label: localeName(id) })),
  ]
  return (
    <List
      navigationTitle={t("section.language")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
    >
      <Section>
        {options.map(option => (
          <Button key={option.id} action={() => setPreference(option.id)}>
            <HStack>
              <Text foregroundStyle="label">{option.label}</Text>
              <Spacer />
              {current === option.id ? <Image systemName="checkmark" font="subheadline" fontWeight="semibold" foregroundStyle="label" /> : null}
            </HStack>
          </Button>
        ))}
      </Section>
    </List>
  )
}

function AccountCard({ account, customCert, needsSignIn, used, limit }: {
  account: string | null
  customCert: string | null
  needsSignIn: boolean
  used: number
  limit: number
}) {
  const title = customCert ?? account ?? t("home.notSignedIn")

  const subtitle = customCert !== null
    ? t("apps.customCertBadge")
    : account === null
      ? t("settings.account.empty")
      : needsSignIn
        ? t("settings.account.needsSignIn")
        : `${t("home.cell.appIds")} ${used} / ${limit}`

  const warnSubtitle = needsSignIn || (customCert === null && account !== null && used >= limit)

  return (
    <NavigationLink destination={<AccountSettingsPage />}>
      <HStack spacing={14} padding={{ vertical: 4 }}>
        <ZStack frame={{ width: 52, height: 52 }} background={<Circle fill={needsSignIn ? "systemOrange" : "systemBlue"} />}>
          {customCert !== null
            ? <Image systemName="checkmark.seal.fill" font="title3" foregroundStyle="white" />
            : account !== null
              ? <Text font="title2" fontWeight="semibold" foregroundStyle="white">{account.slice(0, 1).toUpperCase()}</Text>
              : <Image systemName="person.fill" font="title3" foregroundStyle="white" />}
        </ZStack>
        <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="headline" foregroundStyle="label" lineLimit={1} truncationMode="middle">{title}</Text>
          <Text font="subheadline" monospacedDigit foregroundStyle={warnSubtitle ? "systemOrange" : "secondaryLabel"} lineLimit={1}>
            {subtitle}
          </Text>
        </VStack>
      </HStack>
    </NavigationLink>
  )
}

function imageStatus(): string {
  const image = developerImage.state
  if (image.busy) return t("tool.status.ddiDownloading", { percent: Math.round((image.progress ?? 0) * 100) })
  return image.ready ? megabytes(image.bytes) : t("tool.status.ddiMissing")
}

export function SettingsPage() {
  useLiveTick()
  useSources()
  useCertificates()
  useEntitlements()
  useDeveloperImage()

  const phone = engine.pairedDevice?.name
  const paired = [...(phone === undefined ? [] : [phone]), ...useTvRecords().map(record => record.name)]
  const separator = t("reminder.separator")

  const account = engine.savedAccount
  const customCert = engine.activeCustomCertificate?.name ?? null
  const accountNeedsSignIn = customCert === null && account !== null && engine.accountNeedsSignIn(account)
  const quota = engine.appIdQuota

  const refreshScope = useObservable<RefreshScope>(() => engine.refreshScope)
  const presignedChoice = useObservable<PresignedChoice>(() => loadPresignedChoice())

  const setPresignedChoice = (next: PresignedChoice): void => {
    presignedChoice.setValue(next)
    savePresignedChoice(next)
  }
  const setRefreshScope = (next: RefreshScope): void => {
    refreshScope.setValue(next)
    engine.setRefreshScope(next)
  }

  return (
    <List
      navigationTitle={t("button.settings")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
    >
      <Section>
        <AccountCard
          account={account}
          customCert={customCert}
          needsSignIn={accountNeedsSignIn}
          used={quota?.used ?? engine.activeAccountAppsCount}
          limit={quota?.total ?? 3}
        />
      </Section>

      <Section>
        <SettingRow
          symbol="square.stack.fill"
          tone="systemBlue"
          title={t("sources.title")}
          value={`${availableSources().length}`}
          destination={<SourcesPage />}
        />
        <SettingRow
          symbol="iphone"
          tone="systemGreen"
          title={t("tool.pairing")}
          value={paired.length > 0 ? paired.join(separator) : t("tool.status.notPaired")}
          warn={paired.length === 0}
          destination={<PairingPage />}
        />
      </Section>

      <Section>
        <SettingRow
          symbol="checkmark.seal.fill"
          tone="systemOrange"
          title={t("tool.certificates")}
          value={certificates.loaded ? `${certificates.certs.length}` : ""}
          warn={certificates.certs.some(row => row.expired)}
          destination={<CertsPage />}
        />
        <SettingRow
          symbol="key.fill"
          tone="systemGray"
          title={t("tool.entitlements")}
          value={entitlements.loaded ? `${entitlements.apps.length}` : ""}
          destination={<EntitlementsPage />}
        />
        <SettingRow
          symbol="externaldrive.fill"
          tone="systemGray"
          title={t("settings.ddi")}
          value={imageStatus()}
          warn={!developerImage.state.ready}
          destination={<DeveloperImagePage />}
        />
        <SettingRow
          symbol="bolt.fill"
          tone="systemPurple"
          title={t("settings.jitAddOn")}
          value=""
          destination={<JitAddOnPage />}
        />
      </Section>

      <Section header={<Text>{t("settings.presigned")}</Text>}>
        <Picker
          title={t("settings.presigned.choice")}
          value={presignedChoice.value}
          onChanged={(value: unknown) => setPresignedChoice(value === "install" || value === "resign" ? value : "ask")}
        >
          <Text tag="ask">{t("settings.presigned.ask")}</Text>
          <Text tag="install">{t("install.presigned.install")}</Text>
          <Text tag="resign">{t("install.presigned.resign")}</Text>
        </Picker>
      </Section>

      <Section header={<Text>{t("settings.refresh")}</Text>}>
        <Picker
          title={t("settings.refresh.scope")}
          value={refreshScope.value}
          onChanged={(value: unknown) => setRefreshScope(value === "allAccounts" ? "allAccounts" : "currentAccount")}
        >
          <Text tag="currentAccount">{t("settings.refresh.currentAccount")}</Text>
          <Text tag="allAccounts">{t("settings.refresh.allAccounts")}</Text>
        </Picker>
      </Section>

      <Section
        footer={
          <VStack frame={{ maxWidth: "infinity" }} padding={{ top: 20, bottom: 24 }}>
            <Caption>{`${t("app.title")} ${Script.metadata.version || ""}`}</Caption>
          </VStack>
        }
      >
        <SettingRow
          symbol="globe"
          tone="systemBlue"
          title={t("section.language")}
          value={localeName(getLocale())}
          destination={<LanguagePage />}
        />
        <SettingRow
          symbol="doc.text.fill"
          tone="systemGray"
          title={t("settings.log")}
          value={engine.log.length > 0 ? `${engine.log.length}` : ""}
          destination={<LogPage />}
        />
      </Section>
    </List>
  )
}
