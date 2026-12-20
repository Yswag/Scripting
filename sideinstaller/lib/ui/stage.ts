import { displayName as buildName, type InstallSource } from "../builds"
import type { StepDefinition } from "../engine"
import { t, type TranslationKey } from "../i18n"
import { runFraction } from "../progress"
import { BUILD_LOOK } from "./app-icons"
import { engine } from "./engine"

export const STAGE_LABEL: Record<string, TranslationKey> = {
  reflection: "stage.reflection",
  signin: "stage.signin",
  identity: "stage.identity",
  pair: "stage.pair",
  install: "stage.install",
}

export function stageLabelOf(step: StepDefinition): string {
  return STAGE_LABEL[step.id] !== undefined ? t(STAGE_LABEL[step.id]) : engine.titleOf(step)
}

export function currentStepOf(steps: StepDefinition[]): StepDefinition {
  const live = steps.find(step => {
    const state = engine.stateOf(step.id)
    return state === "running" || state === "blocked" || state === "failed"
  })
  if (live !== undefined) return live
  for (let index = steps.length - 1; index >= 0; index--) {
    if (engine.stateOf(steps[index].id) === "done") return steps[index]
  }
  return steps[0]
}

export function stoppedStepOf(steps: StepDefinition[]): StepDefinition | null {
  return steps.find(step => {
    const state = engine.stateOf(step.id)
    return state === "failed" || state === "blocked"
  }) ?? null
}

export function runProgress(): number {
  return runFraction(engine.steps.map(step => {
    const state = engine.stateOf(step.id)
    return {
      id: step.id,
      done: state === "done",
      fraction: state === "running" ? engine.progressOf(step.id)?.fraction ?? null : null,
    }
  }))
}

export interface InstallIdentity {
  name: string
  iconURL?: string
  iconFile?: string | null
  tint?: string
}

export function installIdentity(): InstallIdentity {
  const target = engine.sourceTarget
  if (target !== null) return { name: target.name, iconURL: target.iconURL, tint: target.tint }
  const source = engine.installSource
  if (source === "import") return { name: engine.importedFileName ?? t("install.import"), iconFile: engine.importedIcon }
  return { name: buildName(source as InstallSource), iconURL: BUILD_LOOK[source].icon, tint: BUILD_LOOK[source].tint }
}
