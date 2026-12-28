import { Path, Script } from "scripting"
import { APP_VERSION, CLIENT_VERSION, PLAYPLAY_CLIENT_ID, PLAYPLAY_VERSION, PLAYPLAY_TOKEN } from "../spotify/constants"

type Bytes = Uint8Array

const BUILTIN_DIRECTORY: string = Path.join(Script.directory, "assets", "playplay")
export const OVERRIDE_DIRECTORY: string = Path.join(FileManager.appGroupDocumentsDirectory, "SpotiRip", "playplay")

export const PLAYPLAY_REQUIRED_FILES: string[] = [
  "client.json",
  "cipher-tables.bin",
  "ciphervm-init-program.bin",
  "ciphervm-init-image.bin",
  "ciphervm-seek-program.bin",
  "ciphervm-seek-image.bin",
  "ciphervm-transform.bin",
  "program.bin.gz",
  "initial-memory.bin.gz",
]
export const PLAYPLAY_OPTIONAL_FILES: string[] = ["derive.wasm"]

export interface PlayplayManifestFile {
  sha256: string
  size: number
}

export interface PlayplayManifest {
  schema: number
  clientVersion: string
  appVersion: string
  files: Record<string, PlayplayManifestFile>
}

export interface PlayplayClientInfo {
  clientVersion: string
  appVersion: string
  playplayVersion: number
  token: string
  clientId: string
}

export interface PlayplayStatus {
  source: "builtin" | "custom"
  clientVersion: string
  appVersion: string
  playplayVersion: number
  files: string[]
}

const encoder = new TextEncoder()

function sha256Hex(bytes: Bytes): string {
  const data: Data | null = Data.fromUint8Array(bytes)
  if (data === null) throw new Error("playplay: sha256 data conversion failed")
  return Crypto.sha256(data).toHexString()
}

export function playplayOverrideActive(): boolean {
  try {
    return FileManager.existsSync(Path.join(OVERRIDE_DIRECTORY, "manifest.json"))
  } catch {
    return false
  }
}

export function playplayAssetDirectory(): string {
  return playplayOverrideActive() ? OVERRIDE_DIRECTORY : BUILTIN_DIRECTORY
}

export function readPlayPlayAsset(name: string): Bytes {
  const path: string = Path.join(playplayAssetDirectory(), name)
  if (!FileManager.existsSync(path)) throw new Error("playplay: missing asset " + name)
  return FileManager.readAsBytesSync(path)
}

export function readPlayplayManifestText(): string | null {
  try {
    if (!playplayOverrideActive()) return null
    return FileManager.readAsStringSync(Path.join(OVERRIDE_DIRECTORY, "manifest.json"))
  } catch {
    return null
  }
}

export function parsePlayplayManifest(text: string): PlayplayManifest {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error("playplay manifest is not valid JSON")
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("playplay manifest must be an object")
  const obj = raw as Record<string, unknown>
  if (obj.schema !== 1) throw new Error("unsupported playplay manifest schema")
  if (typeof obj.clientVersion !== "string" || obj.clientVersion === "") throw new Error("playplay manifest has no clientVersion")
  if (typeof obj.appVersion !== "string" || obj.appVersion === "") throw new Error("playplay manifest has no appVersion")
  const filesRaw: unknown = obj.files
  if (filesRaw === null || typeof filesRaw !== "object" || Array.isArray(filesRaw)) throw new Error("playplay manifest has no files")
  const files: Record<string, PlayplayManifestFile> = {}
  const allowed: string[] = PLAYPLAY_REQUIRED_FILES.concat(PLAYPLAY_OPTIONAL_FILES)
  for (const key of Object.keys(filesRaw as Record<string, unknown>)) {
    if (!allowed.includes(key)) throw new Error("playplay manifest lists an unexpected file " + key)
    const entry = (filesRaw as Record<string, unknown>)[key]
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw new Error("playplay manifest entry is invalid for " + key)
    const record = entry as Record<string, unknown>
    if (typeof record.sha256 !== "string" || !/^[0-9a-fA-F]{64}$/.test(record.sha256)) throw new Error("playplay manifest has an invalid checksum for " + key)
    if (typeof record.size !== "number" || !Number.isInteger(record.size) || record.size < 0) throw new Error("playplay manifest has an invalid size for " + key)
    files[key] = { sha256: record.sha256.toLowerCase(), size: record.size }
  }
  for (const name of PLAYPLAY_REQUIRED_FILES) {
    if (files[name] === undefined) throw new Error("playplay manifest is missing " + name)
  }
  return { schema: 1, clientVersion: obj.clientVersion, appVersion: obj.appVersion, files }
}

export function validatePlayplayClientJson(text: string): { clientVersion: string; appVersion: string; playplayVersion: number; token: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error("playplay client.json is not valid JSON")
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("playplay client.json must be an object")
  const obj = raw as Record<string, unknown>
  if (typeof obj.clientVersion !== "string" || obj.clientVersion === "") throw new Error("playplay client.json has no clientVersion")
  if (typeof obj.appVersion !== "string" || obj.appVersion === "") throw new Error("playplay client.json has no appVersion")
  if (typeof obj.playplayVersion !== "number" || !Number.isInteger(obj.playplayVersion) || obj.playplayVersion <= 0) throw new Error("playplay client.json has an invalid playplayVersion")
  if (typeof obj.token !== "string" || obj.token === "" || !/^[0-9a-fA-F]+$/.test(obj.token) || obj.token.length % 2 !== 0) throw new Error("playplay client.json has an invalid token")
  return { clientVersion: obj.clientVersion, appVersion: obj.appVersion, playplayVersion: obj.playplayVersion, token: obj.token }
}

export function playplayManifestSignature(): string | null {
  const text: string | null = readPlayplayManifestText()
  if (text === null) return null
  return "m" + sha256Hex(encoder.encode(text))
}

export function playplayClientInfo(): PlayplayClientInfo {
  const fallback: PlayplayClientInfo = {
    clientVersion: CLIENT_VERSION,
    appVersion: APP_VERSION,
    playplayVersion: PLAYPLAY_VERSION,
    token: PLAYPLAY_TOKEN,
    clientId: PLAYPLAY_CLIENT_ID,
  }
  if (!playplayOverrideActive()) return fallback
  try {
    const client = validatePlayplayClientJson(FileManager.readAsStringSync(Path.join(OVERRIDE_DIRECTORY, "client.json")))
    return { clientVersion: client.clientVersion, appVersion: client.appVersion, playplayVersion: client.playplayVersion, token: client.token, clientId: PLAYPLAY_CLIENT_ID }
  } catch {
    return fallback
  }
}

export function playplayStatus(): PlayplayStatus {
  const info: PlayplayClientInfo = playplayClientInfo()
  const custom: boolean = playplayOverrideActive()
  let files: string[] = PLAYPLAY_REQUIRED_FILES.slice()
  const text: string | null = custom ? readPlayplayManifestText() : null
  if (text !== null) {
    try {
      files = Object.keys(parsePlayplayManifest(text).files)
    } catch {}
  }
  return {
    source: custom ? "custom" : "builtin",
    clientVersion: info.clientVersion,
    appVersion: info.appVersion,
    playplayVersion: info.playplayVersion,
    files,
  }
}
