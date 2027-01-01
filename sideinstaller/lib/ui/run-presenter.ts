import { useEffect, useObservable } from "scripting"
import type { SourceTarget } from "../engine"
import type { SourceApp, SourceVersion } from "../sources"
import { dismissMilestone, engine, restoreMilestone } from "./engine"

export type RunView = "hidden" | "open" | "minimized"

export interface InstallDraft {
  app: SourceApp
  initial: SourceVersion
}

const PRESENTATION_GAP_MS = 450

export function afterDismissal(): Promise<void> {
  return new Promise<void>(resolve => { setTimeout(() => resolve(), PRESENTATION_GAP_MS) })
}

class RunPresenter {
  private readonly listeners = new Set<() => void>()
  private current: RunView = "hidden"
  private pending: InstallDraft | null = null

  get view(): RunView {
    return this.current
  }

  get draft(): InstallDraft | null {
    return this.pending
  }

  prepare(app: SourceApp, initial: SourceVersion): void {
    if (engine.inRun) {
      this.show("open")
      return
    }
    this.pending = { app, initial }
    this.current = "open"
    this.notify()
  }

  start(): void {
    if (engine.installBlocked) return
    this.pending = null
    if (!engine.inRun) {
      restoreMilestone("installed")
      restoreMilestone("pairing")
      void engine.runAll()
    }
    this.current = "open"
    this.notify()
  }

  install(target: SourceTarget): void {
    if (engine.installBlocked) return
    this.pending = null
    if (!engine.inRun) engine.setSourceTarget(target)
    this.start()
  }

  open(): void {
    this.show("open")
  }

  minimize(): void {
    if (this.pending !== null) {
      this.pending = null
      this.show("hidden")
      return
    }
    this.show("minimized")
  }

  close(): void {
    if (this.pending !== null) {
      this.pending = null
      this.show("hidden")
      return
    }
    if (engine.inRun) {
      this.minimize()
      return
    }
    const steps = engine.steps
    if (steps.length > 0 && engine.doneCount === steps.length) {
      dismissMilestone("installed")
      engine.reset("install")
    }
    this.show("hidden")
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private show(view: RunView): void {
    if (this.current === view) return
    this.current = view
    this.notify()
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

export const runPresenter = new RunPresenter()

export function useRunView(): RunView {
  const view = useObservable<RunView>(() => runPresenter.view)
  useEffect(() => runPresenter.subscribe(() => view.setValue(runPresenter.view)), [])
  return view.value ?? "hidden"
}

export function useInstallDraft(): InstallDraft | null {
  const draft = useObservable<InstallDraft | null>(() => runPresenter.draft)
  useEffect(() => runPresenter.subscribe(() => draft.setValue(runPresenter.draft)), [])
  return draft.value ?? null
}
