import { Navigation, Script } from "scripting"
import { App, createAppController } from "./ui/app"

async function run(): Promise<void> {
  const app = createAppController()
  try {
    await Navigation.present({ element: <App app={app} />, modalPresentationStyle: "fullScreen" })
    await app.close()
  } finally {
    Script.exit()
  }
}

run()
