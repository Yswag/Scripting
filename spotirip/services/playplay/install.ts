import { Path } from "scripting"
import { resetCipherTables } from "./tables"
import { resetCipherTransform } from "./transform"
import { resetCipherVM } from "./ciphervm"
import { resetCipherKernel } from "./cipher"
import { disposeDeriveWorker } from "./derive"
import { selfTestPlayplay } from "./verify"
import {
  OVERRIDE_DIRECTORY,
  PLAYPLAY_REQUIRED_FILES,
  parsePlayplayManifest,
  readPlayplayManifestText,
  validatePlayplayClientJson,
} from "./resources"
import type { PlayplayManifest, PlayplayManifestFile } from "./resources"

const CACHE_DIRECTORY: string = Path.join(FileManager.appGroupDocumentsDirectory, "SpotiRip", "cache", "playplay")
const STAGING_ROOT: string = Path.join(FileManager.appGroupDocumentsDirectory, "SpotiRip", "cache", "playplay-pack")

export interface PlayplayInstallResult {
  clientVersion: string
  appVersion: string
}

function removeDir(path: string): void {
  try {
    if (FileManager.existsSync(path)) FileManager.removeSync(path)
  } catch {}
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sha256File(path: string): string {
  const data: Data | null = Data.fromUint8Array(FileManager.readAsBytesSync(path))
  if (data === null) throw new Error("playplay pack: checksum conversion failed")
  return Crypto.sha256(data).toHexString().toLowerCase()
}

function resetRuntimeCaches(): void {
  resetCipherTables()
  resetCipherTransform()
  resetCipherVM()
  resetCipherKernel()
  disposeDeriveWorker()
  removeDir(CACHE_DIRECTORY)
}

export async function installPlayplayPack(zipPath: string): Promise<PlayplayInstallResult> {
  if (!FileManager.existsSync(zipPath)) throw new Error("playplay pack file not found")
  const stamp: number = Date.now()
  const staging: string = Path.join(STAGING_ROOT, "staging-" + String(stamp))
  const previous: string = Path.join(STAGING_ROOT, "previous-" + String(stamp))
  removeDir(staging)
  removeDir(previous)
  FileManager.createDirectorySync(staging, true)
  try {
    FileManager.unzipSync(zipPath, staging)
    const entries: string[] = FileManager.readDirectorySync(staging)
    const names: Set<string> = new Set<string>()
    for (const name of entries) {
      if (name.includes("/") || name.includes("\\")) throw new Error("playplay pack: nested entries are not allowed")
      const full: string = Path.join(staging, name)
      if (FileManager.isDirectorySync(full)) throw new Error("playplay pack: directories are not allowed")
      names.add(name)
    }
    if (!names.has("manifest.json")) throw new Error("playplay pack: manifest.json is missing")
    const manifest: PlayplayManifest = parsePlayplayManifest(FileManager.readAsStringSync(Path.join(staging, "manifest.json")))
    for (const name of names) {
      if (name === "manifest.json") continue
      if (manifest.files[name] === undefined) throw new Error("playplay pack: unexpected file " + name)
    }
    for (const name of PLAYPLAY_REQUIRED_FILES) {
      if (!names.has(name)) throw new Error("playplay pack: missing required file " + name)
    }
    for (const name of Object.keys(manifest.files)) {
      const entry: PlayplayManifestFile = manifest.files[name]
      const full: string = Path.join(staging, name)
      const size: number = FileManager.statSync(full).size
      if (size !== entry.size) throw new Error("playplay pack: size mismatch for " + name)
      if (sha256File(full) !== entry.sha256) throw new Error("playplay pack: checksum mismatch for " + name)
    }
    const client = validatePlayplayClientJson(FileManager.readAsStringSync(Path.join(staging, "client.json")))
    if (client.clientVersion !== manifest.clientVersion || client.appVersion !== manifest.appVersion) {
      throw new Error("playplay pack: client.json does not match manifest")
    }
    const hadOverride: boolean = FileManager.existsSync(OVERRIDE_DIRECTORY)
    if (hadOverride) FileManager.renameSync(OVERRIDE_DIRECTORY, previous)
    try {
      FileManager.createDirectorySync(Path.dirname(OVERRIDE_DIRECTORY), true)
      FileManager.renameSync(staging, OVERRIDE_DIRECTORY)
    } catch (error) {
      if (hadOverride && !FileManager.existsSync(OVERRIDE_DIRECTORY)) {
        try { FileManager.renameSync(previous, OVERRIDE_DIRECTORY) } catch {}
      }
      throw error
    }
    resetRuntimeCaches()
    try {
      await selfTestPlayplay()
    } catch (error) {
      removeDir(OVERRIDE_DIRECTORY)
      if (hadOverride) {
        try { FileManager.renameSync(previous, OVERRIDE_DIRECTORY) } catch {}
      }
      resetRuntimeCaches()
      throw new Error("playplay pack failed self-test: " + messageOf(error))
    }
    removeDir(previous)
    return { clientVersion: client.clientVersion, appVersion: client.appVersion }
  } finally {
    removeDir(staging)
  }
}

export function restoreBuiltinPlayplay(): void {
  removeDir(OVERRIDE_DIRECTORY)
  resetRuntimeCaches()
}

export function currentPlayplayPackSource(): "builtin" | "custom" {
  return readPlayplayManifestText() !== null ? "custom" : "builtin"
}
