import { useEffect, useState } from "scripting"
import type { AppController } from "../app/controller"
import type { Paint } from "./paint"
import { usePlaybackEnabled } from "./playback"

export interface BarAction {
  count: number
  paint: Paint
  press: () => void
}

const listeners = new Set<() => void>()
let action: BarAction | null = null

export function setBarAction(next: BarAction | null): void {
  if (next === action) return
  action = next
  for (const listener of [...listeners]) listener()
}

export function useBarAction(): BarAction | null {
  const [current, setCurrent] = useState<BarAction | null>(action)
  useEffect(() => {
    const listener = (): void => setCurrent(action)
    listeners.add(listener)
    listener()
    return () => {
      listeners.delete(listener)
    }
  }, [])
  return current
}

export function useHasBottomBar(app: AppController): boolean {
  return usePlaybackEnabled(app)
}
