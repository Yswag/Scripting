import { TabView, Tab, ZStack, useObservable, useEffect } from "scripting"
import { t } from "../i18n"
import { dismissMilestone, useLiveTick } from "./engine"
import { watchInstallCard } from "./install-card"
import { AppsPage } from "./apps"
import { HomePage, MilestoneSheet, milestoneNow } from "./home"
import { SourcesPage } from "./sources"
import { ToolsPage } from "./tools"
import { SettingsPage } from "./settings"

export function RootView() {
  useLiveTick()
  useEffect(watchInstallCard, [])
  const page = useObservable("install")
  const settings = useObservable(false)
  const milestoneTick = useObservable(0)

  const openSettings = () => settings.setValue(true)
  const showInstall = () => page.setValue("install")

  const milestone = milestoneNow()
  const closeMilestone = () => {
    if (milestone === null) return
    dismissMilestone(milestone)
    milestoneTick.setValue((milestoneTick.value ?? 0) + 1)
  }

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      sheet={{
        isPresented: milestone !== null,
        onChanged: (open: boolean) => { if (!open) closeMilestone() },
        content: <MilestoneSheet milestone={milestone} onClose={closeMilestone} />,
      }}
    >
      <TabView
        selection={page}
        sheet={{ isPresented: settings, content: <SettingsPage /> }}
      >
        <Tab title={t("tab.install")} systemImage="iphone" value="install">
          <HomePage onSettings={openSettings} />
        </Tab>
        <Tab title={t("tab.sources")} systemImage="square.stack" value="sources">
          <SourcesPage onSettings={openSettings} onInstall={showInstall} />
        </Tab>
        <Tab title={t("tab.apps")} systemImage="checkmark.seal" value="apps">
          <AppsPage onSettings={openSettings} onShowInstall={showInstall} />
        </Tab>
        <Tab title={t("tab.tools")} systemImage="wrench.and.screwdriver" value="tools">
          <ToolsPage onSettings={openSettings} onShowInstall={showInstall} />
        </Tab>
      </TabView>
    </ZStack>
  )
}

export default RootView
