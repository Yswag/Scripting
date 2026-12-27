import { Script } from "scripting"
import { strings } from "../i18n"
import type { AppController } from "./controller"

interface Choice {
  label: string
  destructive?: boolean
  run: () => void
}

export async function leave(app: AppController, close: () => void): Promise<void> {
  const { unfinished } = app.state()
  if (unfinished === 0) {
    close()
    return
  }
  const t = strings().leave
  const choices: Choice[] = [
    ...(Script.supportsMinimization() ? [{ label: t.minimize, run: () => { void Script.minimize() } }] : []),
    { label: t.cancelAndClose, destructive: true, run: close },
  ]
  const chosen: unknown = await Dialog.actionSheet({
    title: t.downloading(unfinished),
    actions: choices.map(({ label, destructive }) => ({ label, destructive })),
  })
  if (typeof chosen === "number") choices[chosen]?.run()
}
