import {
  Button, HStack, Image, List, ProgressView, Rectangle, Section, Spacer, Text, VStack, ZStack, useObservable,
} from "scripting"
import { CustomCertError, type CustomCertificateRecord } from "../custom-certs"
import { getLocale, t } from "../i18n"
import { parsePkcs12, Pkcs12PasswordError, type ParsedPkcs12 } from "../sign"
import type { Bytes } from "../util"
import { signInWithAccount, signInWithNewAccount } from "./account-sign-in"
import { AppIdsSheet } from "./app-ids"
import { Caption } from "./design"
import { engine, useLiveTick } from "./engine"
import { MachineSection } from "./machine-section"
import { milestoneNow } from "./milestones"
import { RunBar } from "./run-screen"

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

function AccountRow({ email, active, needsSignIn, locked, onUse }: {
  email: string
  active: boolean
  needsSignIn: boolean
  locked: boolean
  onUse: () => void
}) {
  return (
    <Button action={onUse} disabled={locked}>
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
    </Button>
  )
}

function AppIdRow({ onOpen }: { onOpen: () => void }) {
  const quota = engine.appIdQuota
  const used = quota?.used ?? engine.activeAccountAppsCount
  const limit = quota?.total ?? 3
  return (
    <Button action={onOpen}>
      <HStack>
        <Text foregroundStyle="label">{t("home.cell.appIds")}</Text>
        <Spacer />
        <Text font="subheadline" monospacedDigit foregroundStyle={used >= limit ? "systemOrange" : "secondaryLabel"}>
          {`${used} / ${limit}`}
        </Text>
      </HStack>
    </Button>
  )
}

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
        obscureText: true,
        keyboardType: "asciiCapable",
      })
      if (typeof password !== "string") return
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

function CustomCertRow({ cert, active, locked, onUse, onRemove }: {
  cert: CustomCertificateRecord
  active: boolean
  locked: boolean
  onUse: () => void
  onRemove: () => void
}) {
  const expiryText = cert.expiresAt !== null
    ? t("certs.expires", { date: new Date(cert.expiresAt).toLocaleDateString(getLocale(), { dateStyle: "medium" }) })
    : ""
  const meta = [cert.provisionedDevices === null ? t("settings.customCert.enterprise") : cert.appIdPattern, expiryText]
    .filter(part => part.length > 0)
    .join(" · ")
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
  return active ? row : <Button action={onUse} disabled={locked}>{row}</Button>
}

export function AccountSettingsPage() {
  useLiveTick()
  const showingAppIds = useObservable(false)

  const account = engine.savedAccount
  const accounts = engine.savedAccounts
  const customCerts = engine.customCertificates
  const activeSigner = engine.activeSigner
  const activeCustom = engine.activeCustomCertificate
  const locked = engine.isRunning || engine.accountBusy

  return (
    <List
      navigationTitle={t("settings.account")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
      sheet={{
        isPresented: showingAppIds.value === true && milestoneNow() === null,
        onChanged: (open: boolean) => showingAppIds.setValue(open),
        content: <AppIdsSheet />,
      }}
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
              locked={locked}
              onUse={() => { void signInWithAccount(email) }}
            />
          ))}
        {account === null || activeCustom !== null ? null : <AppIdRow onOpen={() => showingAppIds.setValue(true)} />}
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

      <MachineSection locked={locked} />

      <Section header={<Text>{t("settings.customCert")}</Text>}>
        {customCerts.map(cert => (
          <CustomCertRow
            key={cert.serial}
            cert={cert}
            active={activeCustom?.serial === cert.serial}
            locked={locked}
            onUse={() => { engine.useCustomCertificate(cert.serial) }}
            onRemove={() => { void confirmRemoveCert(cert) }}
          />
        ))}
        <Button title={t("settings.customCert.import")} action={() => { void importCustomCertFlow() }} disabled={locked} />
        {activeCustom === null
          ? null
          : <Button title={t("settings.customCert.removeAction")} role="destructive" action={() => { void confirmRemoveCert(activeCustom) }} disabled={locked} />}
      </Section>

    </List>
  )
}
