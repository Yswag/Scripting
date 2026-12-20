import { Navigation, NavigationStack, Script, Tab, TabView, useState } from "scripting"
import { serveDecrypt } from "./lib/service"
import { presentDecrypt } from "./ui/DecryptPage"
import { currentLanguage, setLanguageChoice, t, type Language, type LanguageChoice } from "./ui/i18n"
import { LibraryTab } from "./ui/LibraryTab"
import { SourcesTab } from "./ui/SourcesTab"
import { SourceDetail } from "./ui/SourceDetail"
import { pruneMetaCache, statFile, type IpaFile } from "./ui/store"

function App() {
  const dismiss = Navigation.useDismiss()
  const [language, setLanguage] = useState<Language>(currentLanguage)

  function changeLanguage(choice: LanguageChoice): void {
    setLanguage(setLanguageChoice(choice))
  }

  return (
    <TabView key={language} tint="rgba(88,86,214,1)">
      <Tab title={t("tab.sources")} systemImage="shippingbox.fill">
        <SourcesTab onClose={dismiss} onLanguageChange={changeLanguage} />
      </Tab>
      <Tab title={t("tab.library")} systemImage="lock.open.fill">
        <LibraryTab onClose={dismiss} />
      </Tab>
    </TabView>
  )
}

let presented = false
let detailPresented = false
const canQuit = () => !presented && !detailPresented

function OpenedSource({ file, onAppear }: { file: IpaFile; onAppear: () => void }) {
  const dismiss = Navigation.useDismiss()
  return (
    <NavigationStack>
      <SourceDetail file={file} onAppear={onAppear} onClose={dismiss} />
    </NavigationStack>
  )
}

const openDetails = (ipa: string): Promise<boolean> => {
  if (detailPresented) return Promise.resolve(false)

  const file = statFile(ipa)
  return new Promise((resolve, reject) => {
    const presentation = Navigation.present({
      element: <OpenedSource file={file} onAppear={() => resolve(true)} />,
      modalPresentationStyle: "pageSheet",
    })
    detailPresented = true
    void presentation.then(() => resolve(false), reject).finally(() => {
      detailPresented = false
      setTimeout(() => {
        if (canQuit()) Script.exit()
      }, 0)
    })
  })
}

async function runPage(): Promise<void> {
  presented = true
  try {
    pruneMetaCache()
  } catch {}
  await Navigation.present({ element: <App />, modalPresentationStyle: "fullScreen" })
  Script.exit()
}

serveDecrypt({ canQuit, openDetails, presentDecrypt })

if (Script.invocation.source === "scriptSessionCall") {
  const stop = Script.onResume(() => {
    stop()
    void runPage()
  })
} else {
  void runPage()
}
