import { Button, List, Section, Text } from "scripting"
import type { InstalledRecord } from "../apps"
import { t } from "../i18n"
import { takesJitAddOn } from "../livecontainer"
import { engine, useLiveTick } from "./engine"
import { RunBar } from "./run-screen"

async function install(record: InstalledRecord): Promise<void> {
  try {
    await engine.installJitAddOn(record.identifier)
    await Dialog.alert({ title: t("settings.jitAddOn"), message: t("jitAddOn.installed", { name: record.name }) })
  } catch (error) {
    await Dialog.alert({ title: t("jitAddOn.failed"), message: error instanceof Error ? error.message : String(error) })
  }
}

export function JitAddOnPage() {
  useLiveTick()
  const targets: InstalledRecord[] = engine.installedApps.filter(takesJitAddOn)
  return (
    <List
      navigationTitle={t("settings.jitAddOn")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
    >
      {targets.length === 0
        ? <Section><Text foregroundStyle="secondaryLabel">{t("jitAddOn.noApp")}</Text></Section>
        : targets.map(record => (
          <Section key={record.identifier} header={<Text>{`${record.name} ${record.version}`}</Text>}>
            <Button
              title={t(engine.installingJitAddOn === record.identifier ? "jitAddOn.installing" : "jitAddOn.install")}
              action={() => { void install(record) }}
              disabled={!engine.canInstallJitAddOn(record.identifier)}
            />
          </Section>
        ))}
    </List>
  )
}
