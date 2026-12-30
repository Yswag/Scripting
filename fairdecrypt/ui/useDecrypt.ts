import { useEffect, useState } from "scripting"
import { DecryptCancelled, cancelDecrypt, decryptIPA, type DecryptResult } from "../lib/ipa"
import { patchIPA, type PatchEngine } from "../lib/patch"
import { t } from "./i18n"
import { nextFrame } from "./parts"

export type StepKey = "unpack" | "decrypt" | "detect" | "patch" | "pack"
export type Phase = "idle" | "prepare" | StepKey | "done" | "failed"

export const DECRYPT_STEPS: StepKey[] = ["unpack", "decrypt", "pack"]
export const PATCH_STEPS: StepKey[] = ["detect", "patch", "pack"]
export const DECRYPT_PATCH_STEPS: StepKey[] = ["unpack", "decrypt", "patch", "pack"]

const DECRYPT_SHARE = 0.5

export interface Pipeline {
  decrypt: boolean
  patch: PatchEngine | null
}

export function isBusy(phase: Phase): boolean {
  return (
    phase === "prepare" ||
    phase === "unpack" ||
    phase === "decrypt" ||
    phase === "detect" ||
    phase === "patch" ||
    phase === "pack"
  )
}

export interface DecryptRun {
  phase: Phase
  steps: StepKey[]
  reached: number
  fraction: number
  elapsed: number
  caption: string | null
  cancelling: boolean
  start: (ipa: string, output: string, pipeline?: Pipeline) => Promise<DecryptResult>
  cancel: () => void
}

function errorText(problem: unknown): string {
  return problem instanceof Error ? problem.message : String(problem)
}

function stepsFor(pipeline: Pipeline): StepKey[] {
  if (!pipeline.patch) return DECRYPT_STEPS
  return pipeline.decrypt ? DECRYPT_PATCH_STEPS : PATCH_STEPS
}

function intermediatePath(output: string): string {
  const name = output.slice(output.lastIndexOf("/") + 1)
  return `${FileManager.appGroupDocumentsDirectory}/FairDecrypt/patch-src/${name}`
}

export function useDecrypt(initial: Phase = "idle"): DecryptRun {
  const [phase, setPhase] = useState<Phase>(initial)
  const [steps, setSteps] = useState<StepKey[]>(DECRYPT_STEPS)
  const [reached, setReached] = useState<number>(0)
  const [fraction, setFraction] = useState<number>(0)
  const [caption, setCaption] = useState<string | null>(null)
  const [started, setStarted] = useState<number>(() => Date.now())
  const [elapsed, setElapsed] = useState<number>(0)
  const [cancelling, setCancelling] = useState<boolean>(false)
  const busy = isBusy(phase)

  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [busy, started])

  function enter(step: StepKey, active: StepKey[]): void {
    setPhase(step)
    setReached(Math.max(0, active.indexOf(step)))
  }

  async function start(
    ipa: string,
    output: string,
    pipeline: Pipeline = { decrypt: true, patch: null }
  ): Promise<DecryptResult> {
    const active = stepsFor(pipeline)
    setSteps(active)
    setPhase("prepare")
    setReached(0)
    setFraction(0)
    setCaption(null)
    setStarted(Date.now())
    setElapsed(0)
    setCancelling(false)
    await nextFrame()

    const intermediate = pipeline.decrypt && pipeline.patch ? intermediatePath(output) : null
    try {
      let decryptResult: DecryptResult | null = null
      let patchSource = ipa

      if (pipeline.decrypt) {
        const decryptOutput = intermediate ?? output
        const band = pipeline.patch ? DECRYPT_SHARE : 1
        if (intermediate) await FileManager.createDirectory(intermediate.slice(0, intermediate.lastIndexOf("/")), true)
        decryptResult = await decryptIPA({
          ipaPath: ipa,
          outputPath: decryptOutput,
          onStage: stage => enter(stage === "pack" && pipeline.patch ? "decrypt" : stage, active),
          onLog: setCaption,
          onProgress: value => setFraction(value * band),
        })
        patchSource = decryptOutput
      }

      if (pipeline.patch) {
        const base = pipeline.decrypt ? DECRYPT_SHARE : 0
        const span = 1 - base
        await patchIPA({
          engine: pipeline.patch,
          ipaPath: patchSource,
          outputPath: output,
          onStage: stage => enter(stage === "detect" && pipeline.decrypt ? "patch" : stage, active),
          onLog: setCaption,
          onProgress: value => setFraction(base + value * span),
        })
        if (intermediate && FileManager.existsSync(intermediate)) await FileManager.remove(intermediate)
      }

      setFraction(1)
      setPhase("done")
      HapticFeedback.notificationSuccess()
      return decryptResult
        ? { ...decryptResult, ipaPath: output }
        : { ipaPath: output, decrypted: 0, plain: 0, failed: [], seconds: {} }
    } catch (error) {
      if (intermediate && FileManager.existsSync(intermediate)) {
        try {
          await FileManager.remove(intermediate)
        } catch {}
      }
      if (error instanceof DecryptCancelled) {
        setPhase("idle")
        setReached(0)
        setFraction(0)
        setCaption(t("result.cancelled"))
      } else {
        setCaption(errorText(error))
        setPhase("failed")
        HapticFeedback.notificationError()
      }
      throw error
    }
  }

  function cancel(): void {
    setCancelling(true)
    cancelDecrypt()
  }

  return { phase, steps, reached, fraction, elapsed, caption, cancelling, start, cancel }
}
