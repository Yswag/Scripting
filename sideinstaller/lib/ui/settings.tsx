import {
  Button, HStack, Image, List, Navigation, NavigationLink, NavigationStack, Picker, ProgressView, Rectangle, Script,
  Section, Spacer, Text, TextField, Toggle, Toolbar, ToolbarItem, VStack, ZStack, useObservable,
} from "scripting"
import {
  t, getPreference, getLocale, setPreference, availableLocales, localeName,
  type LocalePreference, type LocaleId,
} from "../i18n"
import {
  DEFAULT_DEVICE_HOST, REFLECTOR_SERVER_ADDRESS, builtInReflectionAvailable, loadConnectionSettings,
  saveConnectionSettings, type TunnelSource,
} from "../connection"
import { startReflector, stopReflector } from "../reflector"
import { startPythonHost } from "../pyhost"
import type { RefreshScope } from "../apps"
import { Caption } from "./design"
import { engine, useLiveTick } from "./engine"
import { LogPage } from "./log"

function Initial({ email }: { email: string }) {
  return (
    <ZStack frame={{ width: 34, height: 34 }}>
      <Rectangle fill="tertiarySystemFill" clipShape="capsule" />
      <Text font="subheadline" fontWeight="semibold" fontDesign="rounded" foregroundStyle="secondaryLabel">
        {email.slice(0, 1).toUpperCase()}
      </Text>
    </ZStack>
  )
}

function AccountRow({ email, active, disabled, onUse }: {
  email: string
  active: boolean
  disabled: boolean
  onUse: () => void
}) {
  const row = (
    <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
      <Initial email={email} />
      <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="body" foregroundStyle="label" lineLimit={1} truncationMode="middle">{email}</Text>
        {active ? <Caption color="systemGreen">{t("settings.account.inUse")}</Caption> : null}
      </VStack>
      {active ? <Image systemName="checkmark" font="subheadline" fontWeight="semibold" foregroundStyle="label" /> : null}
    </HStack>
  )
  return active ? row : <Button action={onUse} disabled={disabled}>{row}</Button>
}

function LogRow() {
  useLiveTick()
  return (
    <NavigationLink destination={<LogPage />}>
      <HStack>
        <Text foregroundStyle="label">{t("settings.log")}</Text>
        <Spacer />
        <Text font="subheadline" foregroundStyle="secondaryLabel" monospacedDigit>{`${engine.log.length}`}</Text>
      </HStack>
    </NavigationLink>
  )
}

let reflectorEnsured = false

export function SettingsPage() {
  const dismiss = Navigation.useDismiss()
  useLiveTick()

  const account = engine.savedAccount
  const accounts = engine.savedAccounts
  const locked = engine.isRunning || engine.accountBusy

  const source = useObservable<TunnelSource>(() => loadConnectionSettings().source)
  const host = useObservable<string>(() => loadConnectionSettings().host)
  const reflector = useObservable<boolean>(() => loadConnectionSettings().reflector === true)
  const builtIn = builtInReflectionAvailable()
  if (reflector.value && !reflectorEnsured) {
    reflectorEnsured = true
    void startReflector().catch(() => {})
  }
  const refreshScope = useObservable<RefreshScope>(() => engine.refreshScope)

  const setRefreshScope = (next: RefreshScope) => {
    refreshScope.setValue(next)
    engine.setRefreshScope(next)
  }
  const setSource = (next: TunnelSource) => {
    source.setValue(next)
    saveConnectionSettings({ source: next, host: host.value, reflector: reflector.value })
  }
  const setHost = (next: string) => {
    host.setValue(next)
    saveConnectionSettings({ source: source.value, host: next, reflector: reflector.value })
  }
  const setReflector = (on: boolean) => {
    reflector.setValue(on)
    saveConnectionSettings({ source: source.value, host: host.value, reflector: on })
    if (on) void startReflector().catch(() => {})
    else void stopReflector().catch(() => {})
  }
  const exportReflectorConfig = async () => {
    try {
      const started = await startReflector()
      const data = Data.fromString(started.config)
      if (data === null) throw new Error(t("settings.connection.reflectorFailed", { message: "encode" }))
      await DocumentPicker.exportFiles({ files: [{ data, name: "SideInstaller-wireguard.conf" }] })
    } catch (error) {
      await Dialog.alert(t("settings.connection.reflectorFailed", { message: error instanceof Error ? error.message : String(error) }))
    }
  }
  const checkReflector = async () => {
    try {
      const host = await startPythonHost()
      const stats = await host.stats()
      if (stats === null) {
        await Dialog.alert(t("settings.connection.reflectorIdle"))
        return
      }
      await Dialog.alert(t("settings.connection.reflectorStats", {
        handshakes: String(stats.handshakes), received: String(stats.received),
        sent: String(stats.sent), problem: stats.problem ?? "—",
      }))
    } catch (error) {
      await Dialog.alert(t("settings.connection.reflectorFailed", { message: error instanceof Error ? error.message : String(error) }))
    }
  }

  return (
    <NavigationStack>
      <List
        navigationTitle={t("button.settings")}
        navigationBarTitleDisplayMode="inline"
        listStyle="insetGroup"
        toolbar={
          <Toolbar>
            <ToolbarItem placement="confirmationAction">
              <Button title={t("button.done")} action={dismiss} />
            </ToolbarItem>
          </Toolbar>
        }
      >
        <Section header={<Text>{t("settings.account")}</Text>}>
          {accounts.length === 0
            ? <Text font="subheadline" foregroundStyle="secondaryLabel" multilineTextAlignment="leading">{t("settings.account.empty")}</Text>
            : accounts.map(email => (
              <AccountRow
                key={email}
                email={email}
                active={email === account}
                disabled={locked}
                onUse={() => { void engine.useAccount(email) }}
              />
            ))}
          {engine.accountBusy
            ? (
              <HStack spacing={10}>
                <ProgressView />
                <Text font="subheadline" foregroundStyle="secondaryLabel">{t("settings.account.signingIn")}</Text>
              </HStack>
            )
            : <Button title={t("settings.account.add")} action={() => { void engine.addAccount() }} disabled={locked} />}
          {account === null
            ? null
            : <Button title={t("settings.account.forget")} role="destructive" action={() => engine.forgetAccount()} disabled={locked} />}
        </Section>

        <Section header={<Text>{t("settings.refresh")}</Text>} footer={<Text>{t("settings.refresh.note")}</Text>}>
          <Picker
            title={t("settings.refresh.scope")}
            value={refreshScope.value}
            onChanged={(value: unknown) => setRefreshScope(value === "allAccounts" ? "allAccounts" : "currentAccount")}
          >
            <Text tag="currentAccount">{t("settings.refresh.currentAccount")}</Text>
            <Text tag="allAccounts">{t("settings.refresh.allAccounts")}</Text>
          </Picker>
        </Section>

        <Section header={<Text>{t("settings.connection")}</Text>} footer={<Text>{reflector.value ? t("settings.connection.reflectorNote", { address: REFLECTOR_SERVER_ADDRESS }) : builtIn ? t("settings.connection.note") : t("settings.connection.hostNote", { default: DEFAULT_DEVICE_HOST })}</Text>}>
          <Toggle
            title={t("settings.connection.reflector")}
            value={reflector.value}
            onChanged={setReflector}
            disabled={locked}
          />
          {reflector.value
            ? (
              <>
                <Button title={t("settings.connection.reflectorExport")} action={() => { void exportReflectorConfig() }} disabled={locked} />
                <Button title={t("settings.connection.reflectorStatus")} action={() => { void checkReflector() }} disabled={locked} />
              </>
            )
            : null}
          {!reflector.value && builtIn
            ? (
              <Picker
                title={t("settings.connection.source")}
                value={source.value}
                onChanged={(value: unknown) => setSource(value === "proxyApp" ? "proxyApp" : "builtIn")}
              >
                <Text tag="builtIn">{t("settings.connection.builtIn")}</Text>
                <Text tag="proxyApp">{t("settings.connection.proxyApp")}</Text>
              </Picker>
            )
            : null}
          {!reflector.value && (!builtIn || source.value === "proxyApp")
            ? (
              <HStack>
                <Text foregroundStyle="label">{t("settings.connection.host")}</Text>
                <TextField
                  title=""
                  value={host.value}
                  prompt={DEFAULT_DEVICE_HOST}
                  keyboardType="numbersAndPunctuation"
                  multilineTextAlignment="trailing"
                  fontDesign="monospaced"
                  onChanged={value => setHost(value)}
                />
              </HStack>
            )
            : null}
          {reflector.value
            ? (
              <HStack>
                <Text foregroundStyle="secondaryLabel">{t("settings.connection.host")}</Text>
                <Spacer />
                <Text fontDesign="monospaced">{REFLECTOR_SERVER_ADDRESS}</Text>
              </HStack>
            )
            : null}
        </Section>

        <Section header={<Text>{t("section.language")}</Text>}>
          <Picker
            title={t("section.language")}
            value={getPreference()}
            onChanged={(value: unknown) => setPreference(value as LocalePreference)}
          >
            <Text tag="system">{t("language.system", { name: localeName(getLocale()) })}</Text>
            {availableLocales.map((id: LocaleId) => <Text key={id} tag={id}>{localeName(id)}</Text>)}
          </Picker>
        </Section>

        <Section
          footer={
            <VStack frame={{ maxWidth: "infinity" }} padding={{ top: 20, bottom: 24 }}>
              <Caption>{`${Script.metadata.name || "SideInstaller"} ${Script.metadata.version || ""}`}</Caption>
            </VStack>
          }
        >
          <LogRow />
        </Section>
      </List>
    </NavigationStack>
  )
}
