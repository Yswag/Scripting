import { Button, List, Navigation, NavigationStack, Script, Section, Text } from "scripting"
import { App, createAppController } from "./ui/app"

function PermissionRequired() {
  const dismiss = Navigation.useDismiss()
  return (
    <NavigationStack preferredColorScheme="dark">
      <List
        navigationTitle="SpotiRip"
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          topBarLeading: <Button title="關閉" systemImage="xmark" labelStyle="iconOnly" action={dismiss} />,
        }}
      >
        <Section>
          <Text>需要檔案權限。請到設定 → 腳本權限開啟檔案讀取與寫入。</Text>
        </Section>
      </List>
    </NavigationStack>
  )
}

async function run(): Promise<void> {
  const granted: string[] = await Script.requestAccess(["fileSystem"])
  if (!granted.includes("fileSystem")) {
    await Navigation.present({ element: <PermissionRequired />, modalPresentationStyle: "fullScreen" })
    Script.exit()
    return
  }
  const app = createAppController()
  try {
    await Navigation.present({ element: <App app={app} />, modalPresentationStyle: "fullScreen" })
  } finally {
    app.close()
    Script.exit()
  }
}

run()
