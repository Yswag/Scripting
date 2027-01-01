import type { Color } from "scripting"
import { daysLeft, expiryOf, urgencyOf, type InstalledRecord } from "../apps"
import { TvInstalledStore, TvRecordStore } from "../tv-state"
import type { RefreshJob } from "../engine"
import { t } from "../i18n"
import { lifeColor } from "./design"
import { engine } from "./engine"

export interface InstalledEntry {
  key: string
  record: InstalledRecord
  device: string
  tv: boolean
  tvUdid: string | null
}

export interface InstalledStatus {
  text: string
  color: Color
  days: number
  busy: boolean
}

export function installedEntries(): InstalledEntry[] {
  const selfName = engine.pairedDevice?.name ?? t("install.target.thisDevice")
  const tvNames = new Map(new TvRecordStore().list().map(tv => [tv.udid, tv.name]))
  return [
    ...engine.installedApps.map(record => ({ key: `ios:${record.identifier}`, record, device: selfName, tv: false, tvUdid: null })),
    ...new TvInstalledStore().list().map(record => ({
      key: `tv:${record.tvUdid}:${record.identifier}`,
      record,
      device: tvNames.get(record.tvUdid) ?? t("apps.tv.badge"),
      tv: true,
      tvUdid: record.tvUdid,
    })),
  ]
}

export function refreshableKeys(): Set<string> {
  return new Set<string>([
    ...engine.refreshableApps.map(record => `ios:${record.identifier}`),
    ...engine.refreshableTvApps().map(record => `tv:${record.tvUdid}:${record.identifier}`),
  ])
}

export function jobOf({ record, tvUdid }: InstalledEntry): RefreshJob | undefined {
  return engine.refreshJobs.find(job => job.bundleId === record.identifier && job.device === tvUdid)
}

export function isGone(record: InstalledRecord): boolean {
  return record.deviceState === "missing" || record.deviceState === "foreign"
}

export function soonestFirst(entries: InstalledEntry[]): InstalledEntry[] {
  const rank = ({ record }: InstalledEntry): number => isGone(record) ? Infinity : daysLeft(record) ?? Number.MAX_SAFE_INTEGER
  return [...entries].sort((a, b) => {
    const left = rank(a)
    const right = rank(b)
    return left === right ? 0 : left - right
  })
}

function shortDate(date: Date): string {
  try {
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

export function installedStatus(record: InstalledRecord, job: RefreshJob | undefined, enabling: boolean, uninstalling = false): InstalledStatus {
  const left = daysLeft(record)
  const days = left === null ? 0 : Math.max(0, Math.min(7, left))
  if (uninstalling) return { text: t("apps.uninstalling"), color: "secondaryLabel", days, busy: true }
  if (enabling) return { text: t("apps.jitWorking"), color: "secondaryLabel", days, busy: true }
  if (job?.state === "pending" || job?.state === "working") return { text: t("apps.refreshingShort"), color: "secondaryLabel", days, busy: true }
  if (job?.state === "done") return { text: t("apps.refreshedShort"), color: "systemGreen", days: 7, busy: false }
  if (job?.state === "failed") return { text: t("state.failed"), color: "systemRed", days, busy: false }
  if (record.deviceState === "missing") return { text: t("apps.device.missing"), color: "tertiaryLabel", days: 0, busy: false }
  if (record.deviceState === "foreign") return { text: t("apps.device.foreign"), color: "systemOrange", days: 0, busy: false }
  if (record.deviceState === "stale") return { text: t("apps.device.stale"), color: "systemOrange", days, busy: false }
  if (record.certificateStatus === "revoked") return { text: t("apps.revoked"), color: "systemRed", days: 0, busy: false }
  if (record.certificateStatus === "expired") return { text: t("apps.expiredPill"), color: "systemRed", days: 0, busy: false }
  const expiry = expiryOf(record)
  if (expiry === null || left === null) return { text: t("apps.noProfile"), color: "tertiaryLabel", days: 0, busy: false }
  if (urgencyOf(record) === "expired") return { text: t("apps.expired", { date: shortDate(expiry) }), color: "systemRed", days: 0, busy: false }
  if (left <= 0) return { text: t("apps.expiresToday"), color: "systemRed", days: 0, busy: false }
  if (left === 1) return { text: t("apps.expiresTomorrow"), color: lifeColor(1), days, busy: false }
  return { text: t("apps.expiresInDays", { days: left }), color: lifeColor(left), days, busy: false }
}
