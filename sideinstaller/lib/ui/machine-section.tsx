import { HStack, NavigationLink, Picker, Section, Spacer, Text, useObservable } from "scripting"
import { t } from "../i18n"
import {
  loadMachineSettings, parseClientInfo, saveMachineSettings, selectedMachine,
  type MachineChoice, type MachineProfile, type MachineSettings,
} from "../apple"
import { MachineEditorPage } from "./machine-editor"

export function MachineSection({ disabled }: { disabled: boolean }) {
  const settings = useObservable<MachineSettings>(() => loadMachineSettings())
  const { choice, custom } = settings.value

  const save = (next: MachineSettings): void => {
    settings.setValue(next)
    saveMachineSettings(next)
  }
  const choose = (next: MachineChoice): void => {
    save({ choice: next, custom: next === "custom" ? custom ?? selectedMachine(settings.value) : custom })
  }

  return (
    <Section header={<Text>{t("settings.machine")}</Text>}>
      <Picker
        title={t("settings.machine.device")}
        value={choice}
        onChanged={(value: unknown) => choose(value === "custom" || value === "windows" ? value : "mac")}
        disabled={disabled}
      >
        <Text tag="mac">Mac</Text>
        <Text tag="windows">Windows</Text>
        <Text tag="custom">{t("settings.machine.custom")}</Text>
      </Picker>
      {choice === "custom" && custom !== null
        ? (
          <NavigationLink
            destination={
              <MachineEditorPage
                initial={custom}
                disabled={disabled}
                onSave={(profile: MachineProfile) => save({ choice: "custom", custom: profile })}
              />
            }
          >
            <HStack>
              <Text foregroundStyle="label">{t("settings.machine.customTitle")}</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel" lineLimit={1}>
                {parseClientInfo(custom.platform, custom.clientInfo)?.model ?? ""}
              </Text>
            </HStack>
          </NavigationLink>
        )
        : null}
    </Section>
  )
}
