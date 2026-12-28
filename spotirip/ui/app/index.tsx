import { Group, Navigation } from "scripting"
import type { QueueItem } from "../../services/queue"
import { SPOTIFY_GREEN } from "../shared/theme"
import { useAppState, type AppController } from "./controller"
import { MainTabs } from "./tabs"

export { createAppController, type AppController } from "./controller"

function unfinishedCount(queue: QueueItem[]): number {
  return queue.filter((item: QueueItem): boolean => item.status === "pending" || item.status === "running").length
}

export function App({ app }: { app: AppController }) {
  const dismiss = Navigation.useDismiss()
  const state = useAppState(app)
  const unfinished: number = unfinishedCount(state.queue)
  const exit = (): void => {
    void (async (): Promise<void> => {
      const remaining: number = unfinishedCount(app.state().queue)
      if (remaining > 0) {
        const confirmed: boolean = await Dialog.confirm({
          title: "停止下載並關閉？",
          message: "還有 " + String(remaining) + " 個項目未完成",
          confirmLabel: "停止並關閉",
          cancelLabel: "繼續下載",
        })
        if (confirmed !== true) return
      }
      app.close()
      dismiss()
    })()
  }
  return (
    <Group preferredColorScheme="dark" tint={SPOTIFY_GREEN}>
      <MainTabs app={app} unfinished={unfinished} exit={exit} />
    </Group>
  )
}
