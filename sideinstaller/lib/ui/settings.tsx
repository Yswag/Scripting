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
import { CustomCertError, type CustomCertificateRecord } from "../custom-certs"
import { parsePkcs12, Pkcs12PasswordError, type ParsedPkcs12 } from "../sign"
import { startReflector, stopReflector } from "../reflector"
import { startPythonHost } from "../pyhost"
import type { RefreshScope } from "../apps"
import type { Bytes } from "../util"
import { signInWithAccount, signInWithNewAccount } from "./account-sign-in"
import { Caption } from "./design"
import { engine, useLiveTick } from "./engine"
import { LogPage } from "./log"
import { MachineSection } from "./machine-section"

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

function AccountRow({ email, active, needsSignIn, disabled, onUse }: {
  email: string
  active: boolean
  needsSignIn: boolean
  disabled: boolean
  onUse: () => void
}) {
  const row = (
    <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
      <Initial email={email} />
      <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="body" foregroundStyle="label" lineLimit={1} truncationMode="middle">{email}</Text>
        {needsSignIn
          ? <Caption color="systemOrange">{t("settings.account.needsSignIn")}</Caption>
          : active ? <Caption color="systemGreen">{t("settings.account.inUse")}</Caption> : null}
      </VStack>
      {active ? <Image systemName="checkmark" font="subheadline" fontWeight="semibold" foregroundStyle="label" /> : null}
    </HStack>
  )
  return <Button action={onUse} disabled={disabled}>{row}</Button>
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

function readPickedBytes(path: string): Bytes {
  const raw: any = FileManager.readAsBytesSync(path)
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer)
}

async function importCustomCertFlow(): Promise<void> {
  try {
    const p12Files = await DocumentPicker.pickFiles({ types: ["public.data", "public.item"], allowsMultipleSelection: false })
    if (p12Files.length === 0) return
    const p12Bytes = readPickedBytes(p12Files[0])

    let parsed: ParsedPkcs12
    try {
      parsed = await parsePkcs12(p12Bytes, "")
    } catch (error) {
      if (!(error instanceof Pkcs12PasswordError)) throw error
      const password = await Dialog.prompt({
        title: t("settings.customCert.passwordTitle"),
        placeholder: t("settings.customCert.passwordPlaceholder"),
      })
      if (password === null) return
      try {
        parsed = await parsePkcs12(p12Bytes, password)
      } catch (retryError) {
        if (retryError instanceof Pkcs12PasswordError) {
          await Dialog.alert(t("settings.customCert.wrongPassword"))
          return
        }
        throw retryError
      }
    }

    await Dialog.alert(t("settings.customCert.pickProfile"))
    const profileFiles = await DocumentPicker.pickFiles({ types: ["public.data", "public.item"], allowsMultipleSelection: false })
    if (profileFiles.length === 0) return
    const profileBytes = readPickedBytes(profileFiles[0])

    const { warnings } = engine.saveCustomCertificate(parsed, profileBytes)
    if (warnings.includes("expired")) {
      await Dialog.alert(t("settings.customCert.warnExpired"))
    } else if (warnings.includes("udidMissing")) {
      await Dialog.alert(t("settings.customCert.warnUdid"))
    }
  } catch (error) {
    if (error instanceof CustomCertError && error.code === "mismatch") {
      await Dialog.alert(t("settings.customCert.mismatch"))
      return
    }
    await Dialog.alert(t("settings.customCert.failed", { message: error instanceof Error ? error.message : String(error) }))
  }
}

async function confirmRemoveCert(cert: CustomCertificateRecord): Promise<void> {
  if (!await Dialog.confirm({
    title: t("settings.customCert.removeTitle"),
    message: t("settings.customCert.removeMessage", { name: cert.name }),
    confirmLabel: t("settings.customCert.removeAction"),
    cancelLabel: t("button.cancel"),
  })) return
  engine.deleteCustomCertificate(cert.serial)
}

function CustomCertRow({ cert, active, disabled, onUse, onRemove }: {
  cert: CustomCertificateRecord
  active: boolean
  disabled: boolean
  onUse: () => void
  onRemove: () => void
}) {
  const expiryText = cert.expiresAt !== null
    ? t("certs.expires", { date: new Date(cert.expiresAt).toLocaleDateString(getLocale(), { dateStyle: "medium" }) })
    : ""
  const meta = [cert.provisionedDevices === null ? t("settings.customCert.enterprise") : cert.appIdPattern, expiryText]
    .filter(part => part.length > 0).join(" · ")
  const row = (
    <HStack
      spacing={12}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      contentShape="rect"
      contextMenu={{
        menuItems: (
          <Button title={t("settings.customCert.removeAction")} systemImage="trash" role="destructive" action={onRemove} />
        ),
      }}
    >
      <ZStack frame={{ width: 34, height: 34 }}>
        <Rectangle fill="tertiarySystemFill" clipShape="capsule" />
        <Image systemName="checkmark.seal" font="subheadline" foregroundStyle="secondaryLabel" />
      </ZStack>
      <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="body" foregroundStyle="label" lineLimit={1} truncationMode="middle">{cert.name}</Text>
        <Caption color={active ? "systemGreen" : "secondaryLabel"} verbatim>
          {active ? `${t("settings.account.inUse")}${meta ? ` · ${meta}` : ""}` : meta}
        </Caption>
      </VStack>
      {active ? <Image systemName="checkmark" font="subheadline" fontWeight="semibold" foregroundStyle="label" /> : null}
    </HStack>
  )
  return active ? row : <Button action={onUse} disabled={disabled}>{row}</Button>
}

export function SettingsPage() {
  const dismiss = Navigation.useDismiss()
  useLiveTick()

  const account = engine.savedAccount
  const accounts = engine.savedAccounts
  const customCerts = engine.customCertificates
  const activeSigner = engine.activeSigner
  const activeCustom = engine.activeCustomCertificate
  const locked = engine.isRunning || engine.accountBusy

  const pairingMode = loadConnectionSettings().pairing ?? "rp"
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
    saveConnectionSettings({ pairing: pairingMode, source: next, host: host.value, reflector: reflector.value })
  }
  const setHost = (next: string) => {
    host.setValue(next)
    saveConnectionSettings({ pairing: pairingMode, source: source.value, host: next, reflector: reflector.value })
  }
  const setReflector = (on: boolean) => {
    reflector.setValue(on)
    saveConnectionSettings({ pairing: pairingMode, source: source.value, host: host.value, reflector: on })
    if (on) void startReflector().catch(() => {})
    else void stopReflector().catch(() => {})
  }
  const exportReflectorConfig = async () => {
    try {
      const started = await startReflector()
      const data = Data.fromString(started.config)
      if (data === null) throw new Error(t("settings.connection.reflectorFailed", { message: "encode" }))
      await DocumentPicker.exportFiles({ files: [{ data, name: "Signet-wireguard.conf" }] })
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
                active={activeSigner?.kind === "appleId" && email === account}
                needsSignIn={engine.accountNeedsSignIn(email)}
                disabled={locked}
                onUse={() => { void signInWithAccount(email) }}
              />
            ))}
          {engine.accountBusy
            ? (
              <HStack spacing={10}>
                <ProgressView />
                <Text font="subheadline" foregroundStyle="secondaryLabel">{t("settings.account.signingIn")}</Text>
              </HStack>
            )
            : <Button title={t("settings.account.add")} action={() => { void signInWithNewAccount() }} disabled={locked} />}
          {account === null
            ? null
            : <Button title={t("settings.account.forget")} role="destructive" action={() => engine.forgetAccount()} disabled={locked} />}
        </Section>

        <MachineSection disabled={locked} />

        <Section header={<Text>{t("settings.customCert")}</Text>}>
          {customCerts.map(cert => (
            <CustomCertRow
              key={cert.serial}
              cert={cert}
              active={activeCustom?.serial === cert.serial}
              disabled={locked}
              onUse={() => { engine.useCustomCertificate(cert.serial) }}
              onRemove={() => { void confirmRemoveCert(cert) }}
            />
          ))}
          <Button title={t("settings.customCert.import")} action={() => { void importCustomCertFlow() }} disabled={locked} />
          {activeCustom === null
            ? null
            : <Button title={t("settings.customCert.removeAction")} role="destructive" action={() => { void confirmRemoveCert(activeCustom) }} disabled={locked} />}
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

        {pairingMode === "lockdown"
          ? null
          : (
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
          )}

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
              <Caption>{`${t("app.title")} ${Script.metadata.version || ""}`}</Caption>
            </VStack>
          }
        >
          <LogRow />
        </Section>
      </List>
    </NavigationStack>
  )
}
