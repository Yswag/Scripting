import { Picker, Text } from "scripting"
import { t } from "../i18n"
import type { TvRecord } from "../tv-state"
import { engine, useLiveTick } from "./engine"
import { useTvRecords } from "./tv-records"

export function useTvTarget(): { tvs: TvRecord[], target: TvRecord | null } {
  const tvs = useTvRecords()
  const target = tvs.find(record => record.udid === engine.tvTargetUdid) ?? null
  return { tvs, target }
}

export function TargetPicker() {
  useLiveTick()
  const { tvs, target } = useTvTarget()
  return (
    <Picker
      key={`${target?.udid ?? ""}|${tvs.map(record => record.udid).join(",")}`}
      title={t("install.target")}
      pickerStyle="inline"
      value={target?.udid ?? ""}
      onChanged={(value: unknown) => {
        const udid = String(value)
        engine.setTvTargetUdid(udid.length === 0 ? null : udid)
      }}
    >
      <Text tag="">{engine.pairedDevice?.name ?? t("install.target.thisDevice")}</Text>
      {tvs.map(record => <Text key={record.udid} tag={record.udid}>{record.name}</Text>)}
    </Picker>
  )
}
