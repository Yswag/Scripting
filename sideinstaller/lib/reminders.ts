import { Notification } from "scripting"
import { expiryOf, type InstalledRecord } from "./apps"
import type { Translate } from "./engine-contracts"

const KIND = "signet.expiry"
const LEGACY_KINDS: readonly string[] = ["sideinstaller.expiry"]
const HOUR_MS = 60 * 60 * 1000
const LEAD_MS = 48 * HOUR_MS
const GROUP_MS = 12 * HOUR_MS

export interface PlannedReminder {
  key: string
  fireAt: Date
  expiresAt: Date
  names: string[]
}

export interface HeldReminder {
  identifier: string
  key: string
}

export interface ReminderMessage {
  key: string
  fireAt: Date
  title: string
  body: string
}

export interface ReminderCentre {
  pending(): Promise<HeldReminder[]>
  delivered(): Promise<HeldReminder[]>
  schedule(message: ReminderMessage): Promise<boolean>
  removePending(identifiers: string[]): Promise<void>
  removeDelivered(identifiers: string[]): Promise<void>
}

interface Expiring {
  name: string
  expiresAt: number
}

function expiringRecords(records: readonly InstalledRecord[]): Expiring[] {
  return records
    .filter(record => record.signerKind !== "customCert" && record.deviceState !== "missing" && record.deviceState !== "foreign")
    .flatMap(record => {
      const expiry = expiryOf(record)
      return expiry === null ? [] : [{ name: record.name, expiresAt: expiry.getTime() }]
    })
    .sort((a, b) => a.expiresAt - b.expiresAt)
}

export function planReminders(records: readonly InstalledRecord[], now: Date = new Date()): PlannedReminder[] {
  const groups: Expiring[][] = []
  for (const app of expiringRecords(records)) {
    if (app.expiresAt - LEAD_MS <= now.getTime()) continue
    const group = groups[groups.length - 1]
    if (group !== undefined && app.expiresAt - group[0].expiresAt <= GROUP_MS) group.push(app)
    else groups.push([app])
  }
  return groups.map(group => {
    const fireAt = group[0].expiresAt - LEAD_MS
    const names = [...new Set(group.map(app => app.name))]
    return { key: `${fireAt}|${names.join("|")}`, fireAt: new Date(fireAt), expiresAt: new Date(group[0].expiresAt), names }
  })
}

function isAnyDue(records: readonly InstalledRecord[], now: Date): boolean {
  return expiringRecords(records).some(app => app.expiresAt - LEAD_MS <= now.getTime())
}

function dateText(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(date)
}

function messageOf(plan: PlannedReminder, t: Translate): ReminderMessage {
  const only = plan.names.length === 1
  return {
    key: plan.key,
    fireAt: plan.fireAt,
    title: only ? t("reminder.one", { name: plan.names[0] }) : t("reminder.many", { count: plan.names.length }),
    body: only ? t("reminder.before", { date: dateText(plan.expiresAt) }) : plan.names.join(t("reminder.separator")),
  }
}

export class ExpiryReminders {
  private tail: Promise<void> = Promise.resolve()

  constructor(private readonly centre: ReminderCentre, private readonly t: Translate) {}

  sync(records: readonly InstalledRecord[], now: Date = new Date()): Promise<void> {
    const run = this.tail.then(() => this.apply(records, now))
    this.tail = run.catch(() => {})
    return run
  }

  private async apply(records: readonly InstalledRecord[], now: Date): Promise<void> {
    const plans = planReminders(records, now)
    const held = await this.centre.pending()
    const heldKeys = new Set(held.map(reminder => reminder.key))
    for (const plan of plans) {
      if (heldKeys.has(plan.key)) continue
      if (!await this.centre.schedule(messageOf(plan, this.t))) throw new Error(this.t("reminder.refused"))
    }
    const wanted = new Set(plans.map(plan => plan.key))
    const outdated = held.filter(reminder => !wanted.has(reminder.key))
    if (outdated.length > 0) await this.centre.removePending(outdated.map(reminder => reminder.identifier))
    if (isAnyDue(records, now)) return
    const delivered = await this.centre.delivered()
    if (delivered.length > 0) await this.centre.removeDelivered(delivered.map(reminder => reminder.identifier))
  }
}

function isOurKind(kind: unknown): boolean {
  return kind === KIND || (typeof kind === "string" && LEGACY_KINDS.includes(kind))
}

function ours(requests: { identifier: string, content: { userInfo: Record<string, unknown> } }[]): HeldReminder[] {
  return requests
    .filter(request => isOurKind(request.content.userInfo?.kind))
    .map(request => ({ identifier: request.identifier, key: String(request.content.userInfo.key ?? "") }))
}

export const systemReminders: ReminderCentre = {
  pending: async () => ours(await Notification.getAllPendings()),
  delivered: async () => ours((await Notification.getAllDelivereds()).map(info => info.request)),
  schedule: ({ key, fireAt, title, body }) => Notification.schedule({
    title,
    body,
    threadIdentifier: KIND,
    userInfo: { kind: KIND, key },
    trigger: new TimeIntervalNotificationTrigger({
      timeInterval: Math.max(1, (fireAt.getTime() - Date.now()) / 1000), repeats: false,
    }),
  }),
  removePending: async identifiers => { await Notification.removePendings(identifiers) },
  removeDelivered: async identifiers => { await Notification.removeDelivereds(identifiers) },
}
