import { createInstallCard, type InstallCardState } from "../../live_activity"
import { t } from "../i18n"
import { activityIcon, prepareActivityIcon } from "../icons"
import { holdBackground } from "../util"
import { engine } from "./engine"
import { currentStepOf, installIdentity, runProgress, stageLabelOf, stoppedStepOf, type InstallIdentity } from "./stage"

const MIN_INTERVAL_MS = 1000

function iconSourceOf(identity: InstallIdentity): string | null {
  return identity.iconFile ?? identity.iconURL ?? null
}

function snapshot(): InstallCardState {
  const steps = engine.steps
  const current = currentStepOf(steps)
  const live = engine.stateOf(current.id) === "running" ? engine.progressOf(current.id) : null
  const stopped = stoppedStepOf(steps)
  const finished = steps.length > 0 && engine.doneCount === steps.length
  const percent = Math.round(runProgress() * 100)
  const identity = installIdentity()
  const source = iconSourceOf(identity)
  const icon = source === null ? null : activityIcon(source)
  return {
    name: identity.name,
    tint: identity.tint,
    ...(icon === null ? {} : { icon }),
    stage: stageLabelOf(current),
    line: stopped !== null
      ? engine.detailOf(stopped.id)
      : finished ? t("install.finished") : live !== null ? t(live.key, live.params) : engine.titleOf(current),
    percent,
    tone: stopped !== null ? "failed" : finished ? "done" : "running",
  }
}

function keyOf(state: InstallCardState): string {
  return `${state.percent}|${state.line}|${state.tone}|${state.stage}|${state.icon ?? ""}`
}

export function watchInstallCard(): () => void {
  const card = createInstallCard()
  card.sweep()
  let active = false
  let lastAt = 0
  let lastKey = ""
  let pending: number | null = null

  const cancelPending = () => {
    if (pending === null) return
    clearTimeout(pending)
    pending = null
  }

  const push = () => {
    pending = null
    if (!active) return
    const state = snapshot()
    const key = keyOf(state)
    if (key === lastKey) return
    lastAt = Date.now()
    lastKey = key
    card.show(state)
  }

  const finish = () => {
    active = false
    cancelPending()
    lastKey = ""
    const state = snapshot()
    void holdBackground().then(async hold => {
      try {
        await card.close(state)
      } finally {
        await hold.release()
      }
    })
  }

  const sync = () => {
    if (!engine.inRunAll) {
      if (active) finish()
      return
    }
    if (!active) {
      active = true
      push()
      const source = iconSourceOf(installIdentity())
      if (source !== null && activityIcon(source) === null) void prepareActivityIcon(source).then(icon => { if (icon !== null) sync() })
      return
    }
    if (pending !== null) return
    const wait = MIN_INTERVAL_MS - (Date.now() - lastAt)
    if (wait <= 0) push()
    else pending = setTimeout(push, wait)
  }

  const stopProgress = engine.subscribeProgress(sync)
  const stopStructure = engine.subscribe(sync)
  return () => {
    stopProgress()
    stopStructure()
    if (active) finish()
  }
}
