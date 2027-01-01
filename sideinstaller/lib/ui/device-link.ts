import { useEffect, useObservable, type Color } from "scripting"
import type { TvLinkState } from "../tv-probe"
import type { TvRecord } from "../tv-state"
import { reflectionSnapshot, type ReflectionSnapshot } from "../engine"
import { t, type TranslationKey } from "../i18n"
import { engine } from "./engine"
import { useTvRecords } from "./tv-records"

export type LinkTone = "ready" | "pending" | "warn" | "down"

export interface LinkStatus {
  tone: LinkTone
  key: TranslationKey
}

export type TvLink = TvLinkState | "checking"

export const TONE_COLOR: Record<LinkTone, Color> = {
  ready: "systemGreen", pending: "systemGray", warn: "systemOrange", down: "systemRed",
}

const UNKNOWN_LINK: ReflectionSnapshot = {
  state: "unknown", wifi: null, mode: "rp", direct: null, hasInterface: false, hasRecord: false,
}

const CHECK_EVERY_SECONDS = 5

function directStatus(link: ReflectionSnapshot): LinkStatus {
  if (link.state === "active") return { tone: "ready", key: "home.link.direct" }
  if (link.state === "noService") return { tone: "warn", key: "home.link.rejected" }
  if (link.state !== "off") return { tone: "pending", key: "home.link.unknown" }
  if (!link.hasRecord) return { tone: "warn", key: "home.link.notImported" }
  return link.hasInterface
    ? { tone: "down", key: "home.link.unreachable" }
    : { tone: "warn", key: "home.link.needsInterface" }
}

export function phoneStatus(link: ReflectionSnapshot): LinkStatus {
  if (link.mode === "lockdown") return directStatus(link)
  switch (link.state) {
    case "active": return { tone: "ready", key: "home.link.active" }
    case "noService": return { tone: "warn", key: "home.link.noService" }
    case "off": return { tone: "down", key: "home.link.off" }
    default: return { tone: "pending", key: "home.link.unknown" }
  }
}

export function tvStatus(state: TvLink): LinkStatus {
  if (state === "active") return { tone: "ready", key: "home.link.direct" }
  if (state === "off") return { tone: "down", key: "home.link.unreachable" }
  return { tone: "pending", key: "home.link.unknown" }
}

function watchNetwork(check: () => void): () => void {
  const device: any = (globalThis as any).Device
  try { device?.addNetworkChangeListener?.(check) } catch { }
  return () => {
    try { device?.removeNetworkChangeListener?.(check) } catch { }
  }
}

function sameLink(a: ReflectionSnapshot, b: ReflectionSnapshot): boolean {
  return a.state === b.state && a.wifi === b.wifi && a.mode === b.mode && a.direct === b.direct
    && a.hasRecord === b.hasRecord && a.hasInterface === b.hasInterface
}

function useCheck(check: (active: () => boolean) => Promise<void>, urgent: () => boolean, signature: string): void {
  useEffect(() => {
    let checking = false
    let alive = true
    const active = (): boolean => alive
    let ticks = 0
    const run = (): void => {
      if (!alive || checking || engine.isRunning) return
      checking = true
      void check(active).catch(() => {}).finally(() => { checking = false })
    }
    run()
    const timer = setInterval(() => {
      ticks += 1
      if (urgent() || ticks % CHECK_EVERY_SECONDS === 0) run()
    }, 1000)
    const stopWatching = watchNetwork(run)
    return () => {
      alive = false
      clearInterval(timer)
      stopWatching()
    }
  }, [signature])
}

export function usePhoneLink(enabled = true): ReflectionSnapshot {
  const link = useObservable<ReflectionSnapshot>(UNKNOWN_LINK)
  useCheck(async active => {
    if (!enabled) return
    const next: ReflectionSnapshot = await reflectionSnapshot().catch((): ReflectionSnapshot => ({
      ...UNKNOWN_LINK, mode: engine.pairingMode,
    }))
    if (!active()) return
    if (link.value === undefined || !sameLink(link.value, next)) link.setValue(next)
  }, () => false, enabled ? "phone" : "phone-off")
  return link.value ?? UNKNOWN_LINK
}

export function useTvLink(tv: TvRecord | null): TvLink {
  const link = useObservable<{ signature: string, state: TvLink }>({ signature: "", state: "checking" })
  const signature = tv === null ? "" : `${tv.udid}|${tv.ip ?? ""}|${tv.port ?? ""}|${tv.manual}`
  useCheck(async active => {
    if (tv === null) return
    const state: TvLinkState = await import("../tv-probe")
      .then(probe => probe.probeTvLink(tv))
      .catch((): TvLinkState => "unknown")
    if (!active()) return
    if (link.value?.signature !== signature || link.value.state !== state) link.setValue({ signature, state })
  }, () => false, signature)
  return link.value?.signature === signature ? link.value.state : "checking"
}

export function useTargetDeviceName(): string {
  const tvs = useTvRecords()
  const udid = engine.tvTargetUdid
  if (udid !== null) {
    return tvs.find(record => record.udid === udid)?.name ?? t("apps.tv.badge")
  }
  return engine.pairedDevice?.name ?? t("install.target.thisDevice")
}
