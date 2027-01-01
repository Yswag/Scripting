import { Button, Divider, HStack, Image, Menu, ProgressView, Spacer, Text, TextField, Toggle, VStack } from "scripting"
import { t } from "../i18n"
import { isValidBundleIdentifier } from "../util"
import { signInWithAccount, signInWithNewAccount } from "./account-sign-in"
import { Hairline } from "./design"
import { useTargetDeviceName } from "./device-link"
import { engine, useLiveTick } from "./engine"
import { TargetPicker, useTvTarget } from "./target-picker"

function DeviceRow({ locked }: { locked: boolean }) {
  useLiveTick()
  const { tvs } = useTvTarget()
  const device = useTargetDeviceName()
  if (tvs.length === 0) return null
  return (
    <VStack spacing={0}>
      <HStack
        spacing={12}
        padding={{ vertical: 12 }}
        sensoryFeedback={{ trigger: engine.tvTargetUdid ?? "", feedback: "selection" }}
      >
        <Text font="subheadline" foregroundStyle="label" fixedSize>{t("install.device")}</Text>
        <Spacer minLength={8} />
        <Menu
          disabled={locked}
          label={
            <HStack spacing={5}>
              <Text font="subheadline" fontWeight="medium" foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle">
                {device}
              </Text>
              <Image systemName="chevron.up.chevron.down" font="caption2" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
            </HStack>
          }
        >
          <TargetPicker />
        </Menu>
      </HStack>
      <Hairline />
    </VStack>
  )
}

function SignerRow({ locked }: { locked: boolean }) {
  useLiveTick()
  const accounts = engine.savedAccounts
  const customCerts = engine.customCertificates
  const activeCustom = engine.activeCustomCertificate
  const activeApple = activeCustom === null ? engine.savedAccount : null
  const needsSignIn = activeApple !== null && engine.accountNeedsSignIn(activeApple)
  const busy = engine.accountBusy
  const displayName = activeCustom?.name ?? activeApple ?? t("home.notSignedIn")
  const warn = activeCustom === null && (activeApple === null || needsSignIn)
  const signerKey = activeCustom !== null ? `cert:${activeCustom.serial}` : `apple:${activeApple ?? ""}`
  const hasSaved = accounts.length > 0 || customCerts.length > 0

  const valueLabel = (
    <HStack spacing={5}>
      {activeCustom !== null
        ? <Image systemName="checkmark.seal.fill" font="caption" foregroundStyle="secondaryLabel" />
        : null}
      <Text
        font="subheadline"
        fontWeight="medium"
        foregroundStyle={warn ? "systemOrange" : "secondaryLabel"}
        lineLimit={1}
        truncationMode="middle"
      >
        {displayName}
      </Text>
      <Image
        systemName={hasSaved ? "chevron.up.chevron.down" : "chevron.right"}
        font="caption2"
        fontWeight="semibold"
        foregroundStyle={warn ? "systemOrange" : "tertiaryLabel"}
      />
    </HStack>
  )

  return (
    <HStack
      spacing={12}
      padding={{ vertical: 12 }}
      sensoryFeedback={{ trigger: signerKey, feedback: "selection" }}
    >
      <Text font="subheadline" foregroundStyle="label" fixedSize>{t("install.signer")}</Text>
      <Spacer minLength={8} />
      {busy
        ? (
          <HStack spacing={6}>
            <ProgressView controlSize="small" />
            <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1}>{t("settings.account.signingIn")}</Text>
          </HStack>
        )
        : hasSaved
          ? (
            <Menu disabled={locked} label={valueLabel}>
              {accounts.map(email => {
                const isCurrent = activeApple !== null && email.toLowerCase() === activeApple.toLowerCase()
                const expired = engine.accountNeedsSignIn(email)
                const label = expired ? `${email} · ${t("settings.account.needsSignIn")}` : email
                return (
                  <Button
                    key={`apple:${email}`}
                    title={label}
                    systemImage={isCurrent ? "checkmark" : undefined}
                    action={() => { if (!isCurrent || expired) void signInWithAccount(email) }}
                  />
                )
              })}
              {accounts.length > 0 && customCerts.length > 0 ? <Divider /> : null}
              {customCerts.map(cert => {
                const isCurrent = activeCustom?.serial === cert.serial
                return (
                  <Button
                    key={`cert:${cert.serial}`}
                    title={cert.name}
                    systemImage={isCurrent ? "checkmark" : "checkmark.seal"}
                    action={() => { if (!isCurrent) engine.useCustomCertificate(cert.serial) }}
                  />
                )
              })}
              <Divider />
              <Button
                key="add-account"
                title={t("settings.account.add")}
                systemImage="plus"
                action={() => { void signInWithNewAccount() }}
              />
            </Menu>
          )
          : (
            <Button
              action={() => { void signInWithNewAccount() }}
              buttonStyle="plain"
              disabled={locked}
            >
              {valueLabel}
            </Button>
          )}
    </HStack>
  )
}

export function InstallOptions({ locked }: { locked: boolean }) {
  useLiveTick()
  const custom = engine.customBundleId
  const showMemory = engine.activeCustomCertificate === null
  const disabled = locked || engine.accountBusy
  return (
    <VStack spacing={0} onAppear={() => { if (!engine.inRun) engine.setCustomBundleId(null) }}>
      <DeviceRow locked={disabled} />
      <SignerRow locked={disabled} />
      <Hairline />
      <Toggle
        title={t("install.customBundleId")}
        value={custom !== null}
        onChanged={(on: boolean) => engine.setCustomBundleId(on ? "" : null)}
        disabled={disabled}
        font="subheadline"
        padding={{ vertical: 10 }}
      />
      {custom !== null
        ? (
          <VStack key="custom-bundle-input" spacing={0} transition={Transition.opacity()}>
            <Hairline />
            <HStack spacing={12} padding={{ vertical: 10 }}>
              <Text font="subheadline" foregroundStyle="secondaryLabel">{t("install.customBundleId.label")}</Text>
              <TextField
                title=""
                value={custom}
                multilineTextAlignment="trailing"
                fontDesign="monospaced"
                autocorrectionDisabled
                textInputAutocapitalization="never"
                foregroundStyle={custom.length === 0 || isValidBundleIdentifier(custom) ? "label" : "systemRed"}
                onChanged={(value: string) => engine.setCustomBundleId(value)}
                disabled={disabled}
              />
            </HStack>
          </VStack>
        )
        : null}
      {showMemory
        ? (
          <VStack key="more-memory" spacing={0} transition={Transition.opacity()}>
            <Hairline />
            <Toggle
              title={t("install.moreMemory")}
              value={engine.requestMoreMemory}
              onChanged={(on: boolean) => engine.setRequestMoreMemory(on)}
              disabled={disabled}
              font="subheadline"
              padding={{ vertical: 10 }}
            />
          </VStack>
        )
        : null}
    </VStack>
  )
}
