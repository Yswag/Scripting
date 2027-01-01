import { isExpired, supportsPlatform, type ProvisioningProfile } from "../profiles"
import { globalStore, type AppPlatform, type KeyValueStore } from "../util"
import type { IpaSignature } from "./inspect"

/** `store`: still encrypted by the App Store. `signed`: signed with a profile that covers the device. */
export type PresignedKind = "store" | "signed"

export interface PresignedDevice {
  udid: string
  platform: AppPlatform
}

function coversDevice(profile: ProvisioningProfile, udid: string): boolean {
  if (profile.plist.ProvisionsAllDevices === true) return true
  const wanted = udid.trim().toLowerCase()
  return wanted.length > 0 && (profile.provisionedDevices ?? []).some(listed => listed.toLowerCase() === wanted)
}

function coversApp(profile: ProvisioningProfile, signature: IpaSignature): boolean {
  const claimed = signature.applicationIdentifier
  const allowed = profile.applicationIdentifier
  const bundle = signature.manifest.identifier
  if (claimed === null || allowed === null || bundle === null) return false
  if (claimed.slice(claimed.indexOf(".") + 1) !== bundle) return false
  return allowed.endsWith("*") ? claimed.startsWith(allowed.slice(0, -1)) : claimed === allowed
}

/** How this IPA can go on this device as it is, or null when it has to be signed first. */
export function presignedKindFor(signature: IpaSignature, device: PresignedDevice, now = new Date()): PresignedKind | null {
  if (signature.encrypted) return "store"
  const { profile } = signature
  if (profile === null || !signature.signedByProfile || isExpired(profile, now)) return null
  if (!supportsPlatform(profile, device.platform) || !coversDevice(profile, device.udid)) return null
  return coversApp(profile, signature) ? "signed" : null
}

export type PresignedChoice = "ask" | "install" | "resign"

const CHOICE_KEY = "install.presigned"

/** `install`: go on as it is. `resign`: sign it here. `confirm`: ask first. */
export type PresignedPrompt = "install" | "confirm" | "resign"

export function presignedPrompt(kind: PresignedKind, choice: PresignedChoice): PresignedPrompt {
  if (kind === "store") return choice === "install" ? "install" : "confirm"
  if (choice === "install") return "install"
  if (choice === "resign") return "resign"
  return "confirm"
}

export function loadPresignedChoice(store: KeyValueStore = globalStore()): PresignedChoice {
  const saved = store.get<string>(CHOICE_KEY)
  return saved === "install" || saved === "resign" ? saved : "ask"
}

export function savePresignedChoice(choice: PresignedChoice, store: KeyValueStore = globalStore()): void {
  store.set(CHOICE_KEY, choice)
}
