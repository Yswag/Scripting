import { Script, Navigation } from "scripting"
import { App } from "./ui/App"
import { AppStore } from "./ui/store"
import { createTelegramGateway } from "./ui/gateway"
import { createSystemClipboard } from "./ui/clipboard"

async function run(): Promise<void> {
  try {
    await Script.requestAccess(["fileSystem"])
  } catch {}
  const store = new AppStore(createTelegramGateway(), createSystemClipboard())
  await Navigation.present({ element: <App store={store} />, modalPresentationStyle: "pageSheet" })
  Script.exit()
}

run()
