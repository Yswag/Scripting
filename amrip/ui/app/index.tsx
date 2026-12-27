import { Group, Navigation, useEffect } from "scripting"
import { LoginScreen } from "../login"
import { useAppState, type AppController } from "./controller"
import { EngineFailure } from "./failure"
import { leave } from "./leave"
import { MainTabs } from "./tabs"

export { createAppController, type AppController } from "./controller"

export function App({ app }: { app: AppController }) {
  const dismiss = Navigation.useDismiss()
  const state = useAppState(app)
  const exit = (): void => { void leave(app, () => dismiss()) }

  useEffect(() => {
    app.library().catch(() => {})
    app.engine().catch(() => {})
  }, [])

  if (!state.signedIn) return <Group><LoginScreen app={app} exit={exit} /></Group>
  if (state.engineError !== null) {
    return <Group><EngineFailure message={state.engineError} retry={() => { app.engine().catch(() => {}) }} exit={exit} /></Group>
  }
  return <Group><MainTabs app={app} unfinished={state.unfinished} region={state.region} exit={exit} /></Group>
}
