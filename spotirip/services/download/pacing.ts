import type { AbortSignal } from "scripting"
import { sleep, throwIfAborted } from "./http"

export interface PacingPlan {
  minSeconds: number
  maxSeconds: number
  longEnabled: boolean
  longEvery: number
  longMinSeconds: number
  longMaxSeconds: number
}

export type PacingNumber = Exclude<keyof PacingPlan, "longEnabled">

export interface PacingLimit {
  min: number
  max: number
  step: number
}

export const DEFAULT_PACING: Readonly<PacingPlan> = {
  minSeconds: 25,
  maxSeconds: 35,
  longEnabled: true,
  longEvery: 7,
  longMinSeconds: 40,
  longMaxSeconds: 140,
}

export const PACING_LIMITS: Readonly<Record<PacingNumber, PacingLimit>> = {
  minSeconds: { min: 0, max: 300, step: 1 },
  maxSeconds: { min: 0, max: 300, step: 1 },
  longEvery: { min: 2, max: 50, step: 1 },
  longMinSeconds: { min: 0, max: 900, step: 5 },
  longMaxSeconds: { min: 0, max: 900, step: 5 },
}

export const PACING_WAIT_LABEL: string = "Waiting before the next track"
export const PACING_LONG_WAIT_LABEL: string = "Longer pause before the next track"

export interface PacingOptions {
  enabled?: boolean
  plan?: PacingPlan
  signal?: AbortSignal
  random?: () => number
  sleep?: (ms: number) => Promise<void>
  onWait?: (label: string, delayMs: number) => void
}

function clampNumber(name: PacingNumber, value: number): number {
  const { min, max } = PACING_LIMITS[name]
  return Math.max(min, Math.min(max, Math.round(value)))
}

export function normalizePacing(raw: unknown): PacingPlan {
  const source: Record<string, unknown> = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : {}
  const read = (name: PacingNumber): number => {
    const value: unknown = source[name]
    return typeof value === "number" && Number.isFinite(value) ? clampNumber(name, value) : DEFAULT_PACING[name]
  }
  const minSeconds: number = read("minSeconds")
  const longMinSeconds: number = read("longMinSeconds")
  return {
    minSeconds,
    maxSeconds: Math.max(minSeconds, read("maxSeconds")),
    longEnabled: typeof source.longEnabled === "boolean" ? source.longEnabled : DEFAULT_PACING.longEnabled,
    longEvery: read("longEvery"),
    longMinSeconds,
    longMaxSeconds: Math.max(longMinSeconds, read("longMaxSeconds")),
  }
}

export function stepPacing(plan: PacingPlan, name: PacingNumber, direction: 1 | -1): PacingPlan {
  const value: number = clampNumber(name, plan[name] + direction * PACING_LIMITS[name].step)
  const next: PacingPlan = { ...plan, [name]: value }
  if (name === "minSeconds") next.maxSeconds = Math.max(value, plan.maxSeconds)
  if (name === "maxSeconds") next.minSeconds = Math.min(value, plan.minSeconds)
  if (name === "longMinSeconds") next.longMaxSeconds = Math.max(value, plan.longMaxSeconds)
  if (name === "longMaxSeconds") next.longMinSeconds = Math.min(value, plan.longMinSeconds)
  return next
}

function randomUnit(random?: () => number): number {
  const source: () => number = random ?? Math.random
  const value: number = source()
  if (!(value > 0)) return 0
  if (value >= 1) return 1 - Number.EPSILON
  return value
}

function randomBetween(minSeconds: number, maxSeconds: number, random?: () => number): number {
  return minSeconds * 1000 + Math.floor(randomUnit(random) * Math.max(0, maxSeconds - minSeconds) * 1000)
}

function isLongPause(index: number, plan: PacingPlan): boolean {
  return plan.longEnabled && plan.longEvery > 0 && index > 0 && index % plan.longEvery === 0
}

export function pacingLabel(index: number, options: PacingOptions = {}): string {
  return isLongPause(index, options.plan ?? DEFAULT_PACING) ? PACING_LONG_WAIT_LABEL : PACING_WAIT_LABEL
}

export function pacingDelayMs(index: number, options: PacingOptions = {}): number {
  if (index <= 0) return 0
  if (options.enabled === false) return 0
  const plan: PacingPlan = options.plan ?? DEFAULT_PACING
  return isLongPause(index, plan)
    ? randomBetween(plan.longMinSeconds, plan.longMaxSeconds, options.random)
    : randomBetween(plan.minSeconds, plan.maxSeconds, options.random)
}

export function formatWait(ms: number): string {
  let seconds: number = Math.round(ms / 1000)
  if (seconds < 0) seconds = 0
  const minutes: number = Math.floor(seconds / 60)
  const rest: number = seconds % 60
  return minutes + ":" + String(rest).padStart(2, "0")
}

export async function waitForPacing(index: number, options: PacingOptions = {}): Promise<void> {
  throwIfAborted(options.signal)
  const delay: number = pacingDelayMs(index, options)
  if (delay <= 0) return
  options.onWait?.(pacingLabel(index, options), delay)
  if (options.sleep !== undefined) {
    await options.sleep(delay)
    throwIfAborted(options.signal)
    return
  }
  await sleep(delay, options.signal)
}
