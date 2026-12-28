import type { AdiPlatform } from "./adi"

export type MachinePlatform = AdiPlatform
export type MachineChoice = MachinePlatform | "custom"
export type MachineField = "model" | "version" | "build"

export interface MachineDetails {
  platform: MachinePlatform
  model: string
  version: string
  build: string
}

export interface MachineProfile {
  platform: MachinePlatform
  clientInfo: string
  userAgent: string
}

export interface MachineSettings {
  choice: MachineChoice
  custom: MachineProfile | null
}

export const MACHINE_SETTINGS_KEY = "signin_machine.json"

export const MACHINE_PRESETS: Record<MachinePlatform, MachineDetails> = {
  mac: { platform: "mac", model: "Mac15,7", version: "27.0", build: "26A5378j" },
  windows: { platform: "windows", model: "PC", version: "6.2(0,0)", build: "9200" },
}

const MODEL_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9,._ -]{0,38}[A-Za-z0-9])?$/

const FIELD_PATTERNS: Record<MachinePlatform, Record<MachineField, RegExp>> = {
  mac: { model: MODEL_PATTERN, version: /^\d{1,3}(?:\.\d{1,3}){1,2}$/, build: /^\d{1,3}[A-Z]\d{1,5}[a-z]?$/ },
  windows: { model: MODEL_PATTERN, version: /^\d{1,3}\.\d{1,3}(?:\(\d{1,3},\d{1,3}\))?$/, build: /^\d{1,6}$/ },
}

const SYSTEM_NAMES: Record<MachinePlatform, string> = { mac: "Mac OS X", windows: "Windows" }
const CLIENT_INFO_PATTERN = /^<([^<>;]+)> <([^<>;]+);([^<>;]+);([^<>;]+)>(.*)$/
const HEADER_PATTERN = /^[\x20-\x7e]{1,300}$/

export function machineFieldValid(platform: MachinePlatform, field: MachineField, value: string): boolean {
  return FIELD_PATTERNS[platform][field].test(value.trim())
}

function isPlatform(value: unknown): value is MachinePlatform {
  return value === "mac" || value === "windows"
}

export function readMachineDetails(value: unknown): MachineDetails | null {
  if (value === null || typeof value !== "object") return null
  const { platform, model, version, build } = value as Record<string, unknown>
  if (!isPlatform(platform) || typeof model !== "string" || typeof version !== "string" || typeof build !== "string") return null
  const details: MachineDetails = { platform, model: model.trim(), version: version.trim(), build: build.trim() }
  const fields: MachineField[] = ["model", "version", "build"]
  return fields.every(field => machineFieldValid(platform, field, details[field])) ? details : null
}

export function machineProfileOf(details: MachineDetails): MachineProfile {
  const { platform, model, version, build } = details
  if (platform === "windows") {
    return {
      platform,
      clientInfo: `<${model}> <Windows;${version};${build}> <com.apple.AuthKit/1 (com.apple.iTunes/12.12.4.1)>`,
      userAgent: "akd/1.0 CFNetwork/808.1.4",
    }
  }
  return {
    platform,
    clientInfo: `<${model}> <Mac OS X;${version};${build}> <com.apple.AuthKit/1 (com.apple.akd/1.0)>`,
    userAgent: `AuthKit/1 (Macintosh; OS X ${version}) (com.apple.akd/1.0)`,
  }
}

export function parseClientInfo(platform: MachinePlatform, clientInfo: string): MachineDetails | null {
  const match = CLIENT_INFO_PATTERN.exec(clientInfo.trim())
  if (match === null || match[2] !== SYSTEM_NAMES[platform]) return null
  return readMachineDetails({ platform, model: match[1], version: match[3], build: match[4] })
}

export function withMachineDetails(profile: MachineProfile, details: MachineDetails): MachineProfile {
  const current = parseClientInfo(profile.platform, profile.clientInfo)
  const generated = machineProfileOf(details)
  if (current === null) return { ...generated, userAgent: profile.userAgent }
  const tail = CLIENT_INFO_PATTERN.exec(profile.clientInfo.trim())?.[5] ?? ""
  return {
    platform: details.platform,
    clientInfo: `<${details.model}> <${SYSTEM_NAMES[details.platform]};${details.version};${details.build}>${tail}`,
    userAgent: profile.userAgent === machineProfileOf(current).userAgent ? generated.userAgent : profile.userAgent,
  }
}

export function clientInfoValid(platform: MachinePlatform, value: string): boolean {
  const text = value.trim()
  const other = platform === "mac" ? /<\s*Windows\s*;/i : /<\s*Mac OS X\s*;/i
  return HEADER_PATTERN.test(text) && !/<\s*macOS\s*;/i.test(text) && !other.test(text)
}

export function userAgentValid(value: string): boolean {
  return HEADER_PATTERN.test(value.trim())
}

export function readCustomMachine(value: unknown): MachineProfile | null {
  const details = readMachineDetails(value)
  if (details !== null) return machineProfileOf(details)
  if (value === null || typeof value !== "object") return null
  const { platform, clientInfo, userAgent } = value as Record<string, unknown>
  if (!isPlatform(platform) || typeof clientInfo !== "string" || typeof userAgent !== "string") return null
  if (!clientInfoValid(platform, clientInfo) || !userAgentValid(userAgent)) return null
  return { platform, clientInfo: clientInfo.trim(), userAgent: userAgent.trim() }
}

export const DEFAULT_MACHINE: MachineProfile = machineProfileOf(MACHINE_PRESETS.mac)

export function readMachineProfile(value: unknown): MachineProfile {
  if (value === null || typeof value !== "object") return DEFAULT_MACHINE
  const { platform, clientInfo, userAgent } = value as Record<string, unknown>
  if (!isPlatform(platform) || typeof clientInfo !== "string" || typeof userAgent !== "string") return DEFAULT_MACHINE
  return { platform, clientInfo, userAgent }
}

export function loadMachineSettings(): MachineSettings {
  const saved = Storage.get<Partial<MachineSettings>>(MACHINE_SETTINGS_KEY)
  if (saved === null || typeof saved !== "object") return { choice: "mac", custom: null }
  const custom = readCustomMachine(saved.custom)
  if (saved.choice === "custom") return { choice: custom === null ? "mac" : "custom", custom }
  return { choice: isPlatform(saved.choice) ? saved.choice : "mac", custom }
}

export function saveMachineSettings(settings: MachineSettings): void {
  Storage.set(MACHINE_SETTINGS_KEY, settings)
}

export function selectedMachine(settings: MachineSettings = loadMachineSettings()): MachineProfile {
  if (settings.choice !== "custom") return machineProfileOf(MACHINE_PRESETS[settings.choice])
  return settings.custom ?? DEFAULT_MACHINE
}
