import { useEffect, useObservable } from "scripting"
import { TvInstalledStore, TvRecordStore, type TvRecord } from "../tv-state"

const listeners = new Set<() => void>()

function changed(): void {
  for (const listener of [...listeners]) listener()
}

export function saveTvRecord(record: TvRecord): void {
  new TvRecordStore().save(record)
  changed()
}

export function removeTvRecord(udid: string): void {
  new TvRecordStore().remove(udid)
  new TvInstalledStore().forgetTv(udid)
  changed()
}

export function useTvRecords(): TvRecord[] {
  const tick = useObservable(0)
  useEffect(() => {
    const bump = (): void => tick.setValue((tick.value ?? 0) + 1)
    listeners.add(bump)
    return () => { listeners.delete(bump) }
  }, [])
  void tick.value
  return new TvRecordStore().list()
}
