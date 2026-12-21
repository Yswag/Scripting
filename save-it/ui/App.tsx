import { AppEvents, ZStack, useEffect, useState } from "scripting"
import type { ScenePhase } from "scripting"
import type { AppStore } from "./store"
import { useAppState } from "./useAppState"
import { LoginScreen } from "./screens/LoginScreen"
import { MainScreen } from "./screens/MainScreen"
import { SettingsSheet } from "./screens/SettingsSheet"

export function App({ store }: { store: AppStore }) {
  const { mode } = useAppState(store)
  const [settingsOpen, setSettingsOpen] = useState(false)

  useEffect(() => {
    void store.start()
    const onPhase = (phase: ScenePhase) => {
      if (phase === "active") void store.checkClipboard()
    }
    AppEvents.scenePhase.addListener(onPhase)
    return () => AppEvents.scenePhase.removeListener(onPhase)
  }, [store])

  useEffect(() => {
    if (mode !== "main") return
    Keyboard.hide()
    void store.checkClipboard()
  }, [mode])

  const openSettings = () => {
    Keyboard.hide()
    setSettingsOpen(true)
  }

  return (
    <ZStack
      sheet={{
        isPresented: settingsOpen,
        onChanged: setSettingsOpen,
        content: <SettingsSheet store={store} onClose={() => setSettingsOpen(false)} />,
      }}
    >
      {mode === "login" ? (
        <LoginScreen store={store} onOpenSettings={openSettings} />
      ) : (
        <MainScreen store={store} onOpenSettings={openSettings} />
      )}
    </ZStack>
  )
}
