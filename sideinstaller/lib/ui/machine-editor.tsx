import { HStack, List, Picker, Section, Text, TextField, useObservable } from "scripting"
import { t, type TranslationKey } from "../i18n"
import {
  clientInfoValid, machineFieldValid, readCustomMachine, userAgentValid,
  type MachineField, type MachinePlatform, type MachineProfile,
} from "../apple"
import { draftForPlatform, draftOf, editClientInfo, editField, editUserAgent, type MachineDraft } from "./machine-draft"

const FIELDS: { field: MachineField, title: TranslationKey }[] = [
  { field: "model", title: "settings.machine.model" },
  { field: "version", title: "settings.machine.version" },
  { field: "build", title: "settings.machine.build" },
]

function HeaderField({ value, valid, disabled, onChanged }: {
  value: string
  valid: boolean
  disabled: boolean
  onChanged: (value: string) => void
}) {
  return (
    <TextField
      title=""
      value={value}
      axis="vertical"
      font="subheadline"
      fontDesign="monospaced"
      autocorrectionDisabled
      textInputAutocapitalization="never"
      foregroundStyle={valid ? "label" : "systemRed"}
      onChanged={onChanged}
      disabled={disabled}
    />
  )
}

export function MachineEditorPage({ initial, disabled, onSave }: {
  initial: MachineProfile
  disabled: boolean
  onSave: (profile: MachineProfile) => void
}) {
  const draft = useObservable<MachineDraft>(() => draftOf(initial))
  const { profile, fields } = draft.value

  const update = (next: MachineDraft): void => {
    draft.setValue(next)
    const valid = readCustomMachine(next.profile)
    if (valid !== null) onSave(valid)
  }
  const choosePlatform = (platform: MachinePlatform): void => {
    if (platform !== profile.platform) update(draftForPlatform(platform))
  }

  return (
    <List navigationTitle={t("settings.machine.customTitle")} navigationBarTitleDisplayMode="inline" listStyle="insetGroup">
      <Section>
        <Picker
          title={t("settings.machine.platform")}
          value={profile.platform}
          onChanged={(value: unknown) => choosePlatform(value === "windows" ? "windows" : "mac")}
          disabled={disabled}
        >
          <Text tag="mac">Mac</Text>
          <Text tag="windows">Windows</Text>
        </Picker>
        {FIELDS.map(({ field, title }) => (
          <HStack key={field}>
            <Text foregroundStyle="label">{t(title)}</Text>
            <TextField
              title=""
              value={fields[field]}
              multilineTextAlignment="trailing"
              fontDesign="monospaced"
              autocorrectionDisabled
              textInputAutocapitalization="never"
              foregroundStyle={machineFieldValid(profile.platform, field, fields[field]) ? "label" : "systemRed"}
              onChanged={(value: string) => update(editField(draft.value, field, value))}
              disabled={disabled}
            />
          </HStack>
        ))}
      </Section>
      <Section header={<Text>{t("settings.machine.clientInfo")}</Text>}>
        <HeaderField
          value={profile.clientInfo}
          valid={clientInfoValid(profile.platform, profile.clientInfo)}
          disabled={disabled}
          onChanged={(value: string) => update(editClientInfo(draft.value, value))}
        />
      </Section>
      <Section header={<Text>{t("settings.machine.userAgent")}</Text>}>
        <HeaderField
          value={profile.userAgent}
          valid={userAgentValid(profile.userAgent)}
          disabled={disabled}
          onChanged={(value: string) => update(editUserAgent(draft.value, value))}
        />
      </Section>
    </List>
  )
}
