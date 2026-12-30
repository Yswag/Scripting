import { globalStore, type KeyValueStore } from "../util"

export interface TvHostKey {
  identifier: string
  publicKey: string
  privateKey: string
}

export interface TvRecord {
  udid: string
  name: string
  model: string
  accountId: string
  deviceAltIrk: string
  host: TvHostKey
  ip: string | null
  port: number | null
  manual: boolean
  pairedAt: string
}

const RECORDS_KEY = "atv.records"

function isString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}

function isRecord(value: unknown): value is TvRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const host = record.host as Record<string, unknown> | null
  return isString(record.udid) && isString(record.name) && isString(record.model)
    && isString(record.accountId) && isString(record.deviceAltIrk)
    && host !== null && typeof host === "object"
    && isString(host.identifier) && isString(host.publicKey) && isString(host.privateKey)
    && (record.ip === null || typeof record.ip === "string")
    && (record.port === null || typeof record.port === "number")
    && typeof record.manual === "boolean"
}

export class TvRecordStore {
  constructor(private readonly store: KeyValueStore = globalStore()) {}

  list(): TvRecord[] {
    const raw = this.store.get<TvRecord[]>(RECORDS_KEY)
    if (!Array.isArray(raw)) return []
    return raw.filter(isRecord)
  }

  get(udid: string): TvRecord | null {
    return this.list().find(record => record.udid === udid) ?? null
  }

  save(record: TvRecord): void {
    const records = this.list().filter(existing => existing.udid !== record.udid)
    records.push(record)
    this.store.set(RECORDS_KEY, records)
  }

  updateEndpoint(udid: string, endpoint: { ip?: string, port?: number | null }): TvRecord | null {
    const records = this.list()
    const index = records.findIndex(record => record.udid === udid)
    if (index < 0) return null
    const next: TvRecord = {
      ...records[index],
      ...(endpoint.ip === undefined ? {} : { ip: endpoint.ip }),
      ...(endpoint.port === undefined ? {} : { port: endpoint.port }),
    }
    records[index] = next
    this.store.set(RECORDS_KEY, records)
    return next
  }

  remove(udid: string): void {
    this.store.set(RECORDS_KEY, this.list().filter(record => record.udid !== udid))
  }
}
