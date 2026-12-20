import { Navigation, NavigationStack, Script } from "scripting"
import { HomeView } from "./src/home"

async function run() {
  // 首頁維持預設的 sheet：下面沒有狀態列、有下拉手勢可以離開腳本。
  // 遊戲頁另外用 overFullScreen 蓋上去（home.tsx 的 play）。
  await Navigation.present(<NavigationStack><HomeView /></NavigationStack>)
  Script.exit()
}

run()
