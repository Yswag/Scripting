import { useEffect, useState } from "scripting"
import type { AppStore, AppState } from "./store"

export function useAppState(store: AppStore): AppState {
  const [state, setState] = useState<AppState>(store.getState())
  useEffect(() => store.subscribe(setState), [store])
  return state
}
