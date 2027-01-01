import { recordAfterRefresh, recordOfInstall, type CertificateStatus, type DeviceState, type InstallFacts, type InstalledRecord } from "../apps"
import type { ProvisioningProfile } from "../sign"
import { globalStore, type KeyValueStore } from "../util"

export interface TvInstalledRecord extends InstalledRecord {
  tvUdid: string
}

const KEY = "atv.installed"

function isTvInstalledRecord(value: unknown): value is TvInstalledRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return typeof record.tvUdid === "string" && record.tvUdid.length > 0
    && typeof record.identifier === "string" && record.identifier.length > 0
}

export function tvRecordOfInstall(tvUdid: string, facts: InstallFacts): TvInstalledRecord {
  return { ...recordOfInstall(facts), tvUdid }
}

export class TvInstalledStore {
  constructor(private readonly store: KeyValueStore = globalStore()) {}

  list(tvUdid?: string): TvInstalledRecord[] {
    const raw = this.store.get<TvInstalledRecord[]>(KEY)
    if (!Array.isArray(raw)) return []
    const records = raw.filter(isTvInstalledRecord)
    return tvUdid === undefined ? records : records.filter(record => record.tvUdid === tvUdid)
  }

  remember(record: TvInstalledRecord): void {
    const records = this.list().filter(existing => existing.tvUdid !== record.tvUdid || existing.identifier !== record.identifier)
    records.push(record)
    this.store.set(KEY, records)
  }

  forget(tvUdid: string, identifier: string): void {
    this.store.set(KEY, this.list().filter(record => record.tvUdid !== tvUdid || record.identifier !== identifier))
  }

  forgetTv(tvUdid: string): void {
    this.store.set(KEY, this.list().filter(record => record.tvUdid !== tvUdid))
  }

  updateDates(tvUdid: string, identifier: string, profile: ProvisioningProfile, now = new Date()): void {
    this.update(tvUdid, identifier, record => ({ ...recordAfterRefresh(record, profile, now), tvUdid }))
  }

  setCertificateStatus(tvUdid: string, identifier: string, status: CertificateStatus): void {
    this.update(tvUdid, identifier, record => ({ ...record, certificateStatus: status }))
  }

  setDeviceStates(tvUdid: string, updates: { identifier: string, state: DeviceState }[]): void {
    const checkedAt = new Date().toISOString()
    for (const update of updates) {
      this.update(tvUdid, update.identifier, record => ({ ...record, deviceState: update.state, checkedAt }))
    }
  }

  setRefreshFailure(tvUdid: string, identifier: string, failure: string | null): void {
    this.update(tvUdid, identifier, record => ({ ...record, refreshFailure: failure }))
  }

  private update(tvUdid: string, identifier: string, change: (record: TvInstalledRecord) => TvInstalledRecord): void {
    const records = this.list()
    const index = records.findIndex(record => record.tvUdid === tvUdid && record.identifier === identifier)
    if (index < 0) return
    records[index] = change(records[index])
    this.store.set(KEY, records)
  }
}
