import {
  MACHINE_PRESETS, machineProfileOf, parseClientInfo, readMachineDetails, withMachineDetails,
  type MachineField, type MachinePlatform, type MachineProfile,
} from "../apple"

export interface MachineDraft {
  profile: MachineProfile
  fields: Record<MachineField, string>
}

function fieldsOf(profile: MachineProfile): Record<MachineField, string> {
  const details = parseClientInfo(profile.platform, profile.clientInfo)
  return { model: details?.model ?? "", version: details?.version ?? "", build: details?.build ?? "" }
}

function singleLine(value: string): string {
  return value.replace(/\s*[\r\n]+\s*/g, " ")
}

export function draftOf(profile: MachineProfile): MachineDraft {
  return { profile, fields: fieldsOf(profile) }
}

export function draftForPlatform(platform: MachinePlatform): MachineDraft {
  return draftOf(machineProfileOf(MACHINE_PRESETS[platform]))
}

export function editField(draft: MachineDraft, field: MachineField, value: string): MachineDraft {
  const fields: Record<MachineField, string> = { ...draft.fields, [field]: value }
  const details = readMachineDetails({ platform: draft.profile.platform, ...fields })
  return { fields, profile: details === null ? draft.profile : withMachineDetails(draft.profile, details) }
}

export function editClientInfo(draft: MachineDraft, value: string): MachineDraft {
  return draftOf({ ...draft.profile, clientInfo: singleLine(value) })
}

export function editUserAgent(draft: MachineDraft, value: string): MachineDraft {
  return { ...draft, profile: { ...draft.profile, userAgent: singleLine(value) } }
}
