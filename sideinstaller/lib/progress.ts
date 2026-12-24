import type { Translate, TranslationKey } from "./i18n"

export interface StepProgress {
  phase: string
  fraction: number | null
  key: TranslationKey
  params?: Record<string, string | number>
}

export type InstallPhase = "prepare" | "transfer" | "device"

export const INSTALL_PHASE_WEIGHTS: ReadonlyArray<readonly [InstallPhase, number]> = [
  ["prepare", 0.15],
  ["transfer", 0.4],
  ["device", 0.45],
]

export const INSTALL_PHASE_EXPECTED_MS: Readonly<Record<InstallPhase, number>> = {
  prepare: 8000,
  transfer: 12_000,
  device: 24_000,
}

export const ESTIMATE_CEILING = 0.9

export function estimatedWithin(elapsedMs: number, expectedMs: number): number {
  if (!(elapsedMs > 0) || !(expectedMs > 0)) return 0
  return ESTIMATE_CEILING * (1 - Math.exp(-elapsedMs / expectedMs))
}

function phaseIndex(phase: InstallPhase): number {
  return INSTALL_PHASE_WEIGHTS.findIndex(([name]) => name === phase)
}

export class InstallTimeline {
  private current: InstallPhase = "prepare"
  private startedAt: number
  private measured: number | null = null
  private floor = 0

  constructor(private readonly now: () => number = () => Date.now()) {
    this.startedAt = now()
  }

  get phase(): InstallPhase {
    return this.current
  }

  enter(phase: InstallPhase): void {
    if (phaseIndex(phase) <= phaseIndex(this.current)) return
    this.current = phase
    this.startedAt = this.now()
    this.measured = null
  }

  measure(within: number | null): void {
    this.measured = within === null ? null : clampFraction(within)
  }

  fraction(): number {
    const within = this.measured
      ?? estimatedWithin(this.now() - this.startedAt, INSTALL_PHASE_EXPECTED_MS[this.current])
    this.floor = Math.max(this.floor, installFraction(this.current, within))
    return this.floor
  }
}

export interface ForegroundTask {
  key: TranslationKey
  params?: Record<string, string | number>
}

export function clampFraction(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

export function installFraction(phase: InstallPhase, within: number | null): number {
  let start = 0
  for (const [name, weight] of INSTALL_PHASE_WEIGHTS) {
    if (name === phase) return start + weight * clampFraction(within ?? 0)
    start += weight
  }
  return start
}

export const STEP_WEIGHTS: Readonly<Record<string, number>> = { install: 21 }

export function stepWeight(id: string): number {
  return STEP_WEIGHTS[id] ?? 1
}

export interface RunStepProgress {
  id: string
  done: boolean
  fraction: number | null
}

export function runFraction(steps: ReadonlyArray<RunStepProgress>): number {
  let total = 0
  let reached = 0
  for (const step of steps) {
    const weight = stepWeight(step.id)
    total += weight
    reached += weight * (step.done ? 1 : clampFraction(step.fraction ?? 0))
  }
  return total <= 0 ? 0 : clampFraction(reached / total)
}

export class RateMeter {
  private readonly samples: Array<{ at: number, bytes: number }> = []

  constructor(private readonly windowMs: number = 2000, private readonly minimumSpanMs: number = 500) {}

  restart(): void {
    this.samples.length = 0
  }

  sample(bytes: number, at: number = Date.now()): void {
    this.samples.push({ at, bytes })
    while (this.samples.length > 2 && at - this.samples[1].at >= this.windowMs) this.samples.shift()
  }

  bytesPerSecond(): number | null {
    if (this.samples.length < 2) return null
    const first = this.samples[0]
    const last = this.samples[this.samples.length - 1]
    const span = last.at - first.at
    if (span < this.minimumSpanMs || last.bytes <= first.bytes) return null
    return (last.bytes - first.bytes) / (span / 1000)
  }

  secondsLeft(totalBytes: number): number | null {
    const rate = this.bytesPerSecond()
    if (rate === null || this.samples.length === 0) return null
    const remaining = Math.max(0, totalBytes - this.samples[this.samples.length - 1].bytes)
    return remaining / rate
  }
}

const MEBIBYTE = 1024 * 1024

export function megabytes(bytes: number): string {
  const value = bytes / MEBIBYTE
  return value >= 10 ? String(Math.round(value)) : value.toFixed(1)
}

export function formatDuration(seconds: number, t: Translate): string {
  const whole = Math.max(1, Math.round(seconds))
  if (whole < 60) return t("duration.seconds", { seconds: whole })
  return t("duration.minutes", { minutes: Math.floor(whole / 60), seconds: whole % 60 })
}

export function transferProgress(
  fraction: number,
  foreground: ForegroundTask | null,
  sent: number,
  total: number,
  meter: RateMeter,
  t: Translate,
): StepProgress {
  const base = { done: megabytes(sent), total: megabytes(total) }
  if (foreground !== null) {
    if (total <= 0) return { phase: `transfer:${foreground.key}`, fraction, key: foreground.key, params: foreground.params }
    return {
      phase: `transfer:${foreground.key}`,
      fraction,
      key: "install.phase.withUpload",
      params: { ...base, task: t(foreground.key, foreground.params) },
    }
  }
  const rate = meter.bytesPerSecond()
  const left = meter.secondsLeft(total)
  return {
    phase: "transfer",
    fraction,
    key: rate === null || left === null ? "install.phase.upload" : "install.phase.uploadRate",
    params: rate === null || left === null
      ? base
      : { ...base, speed: megabytes(rate), eta: formatDuration(left, t) },
  }
}
