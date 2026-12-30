import { readMeta, type IpaPlatform, type RawMeta } from "../lib/ipa"
import type { PatchEngine } from "../lib/patch"
import { t } from "./i18n"
import { IS_MAC } from "./platform"

const META_KEY = "ipa-meta"

export function sourcesDirectory(): string {
  return FileManager.documentsDirectory + "/app-temp"
}

export function libraryDirectory(): string {
  return FileManager.documentsDirectory + "/FairDecrypt"
}

function iconDirectory(): string {
  return FileManager.appGroupDocumentsDirectory + "/FairDecrypt/icons"
}

export interface IpaFile {
  path: string
  fileName: string
  bytes: number
  modified: number
}

export function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1)
}

function under(path: string, root: string): string | null {
  const base = root.replace(/\/+$/, "").replace(/^\/private/, "")
  const target = path.replace(/^\/private/, "")
  return target === base || target.startsWith(base + "/") ? target.slice(base.length) : null
}

export function filesLocation(path: string, short = false): string {
  const folder = path.slice(0, path.lastIndexOf("/"))
  if (IS_MAC) {
    if (!short) return folder
    const documents = FileManager.documentsDirectory.replace(/\/+$/, "")
    const home = documents.replace(/\/Documents$/, "")
    if (home !== documents && (folder === home || folder.startsWith(home + "/"))) {
      return "~" + folder.slice(home.length)
    }
    return folder
  }
  const roots: [string | null, string][] = [
    [FileManager.documentsDirectory, t(IS_MAC ? "place.mac" : Device.model.toLowerCase().includes("ipad") ? "place.ipad" : "place.iphone")],
    [FileManager.isiCloudEnabled ? FileManager.iCloudDocumentsDirectory : null, t("place.icloud")],
  ]
  for (const [root, place] of roots) {
    const rest = root ? under(folder, root) : null
    if (rest !== null) return [place, "Scripting", ...rest.split("/").filter(Boolean)].join(" › ")
  }
  return folder
}

export function formatSize(bytes: number): string {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / 1_048_576))} MB`
}

function listIPA(dir: string): IpaFile[] {
  if (!FileManager.existsSync(dir)) return []
  return FileManager.readDirectorySync(dir)
    .filter(name => name.toLowerCase().endsWith(".ipa"))
    .map(name => {
      const path = dir + "/" + name
      const stat = FileManager.statSync(path)
      return { path, fileName: name, bytes: stat?.size ?? 0, modified: stat?.modificationDate ?? 0 }
    })
    .sort((a, b) => b.modified - a.modified)
}

export function listSources(): IpaFile[] {
  return listIPA(sourcesDirectory())
}

export function listLibrary(): IpaFile[] {
  return listIPA(libraryDirectory())
}

export async function importSources(): Promise<number> {
  const picked = await DocumentPicker.pickFiles({
    types: ["public.data"],
    allowsMultipleSelection: true,
    shouldShowFileExtensions: true,
  })
  const ipas = picked.filter(path => path.toLowerCase().endsWith(".ipa"))
  if (picked.length > 0 && ipas.length === 0) throw new Error(t("sources.noneSelected"))

  const dir = sourcesDirectory()
  await FileManager.createDirectory(dir, true)
  for (const source of ipas) {
    const target = dir + "/" + fileName(source)
    if (FileManager.existsSync(target)) await FileManager.remove(target)
    await FileManager.copyFile(source, target)
  }
  return ipas.length
}

export async function removeFile(file: IpaFile): Promise<void> {
  if (FileManager.existsSync(file.path)) await FileManager.remove(file.path)
  forgetMeta(file)
}

export function factsLine(meta: IpaMeta | null, bytes: number): string {
  return [meta?.shortVersion ? `v${meta.shortVersion}` : null, formatSize(bytes)].filter(Boolean).join("  ·  ")
}

export function versionLine(meta: IpaMeta | null): string {
  if (!meta?.shortVersion) return " "
  return meta.build && meta.build !== meta.shortVersion ? `v${meta.shortVersion} (${meta.build})` : `v${meta.shortVersion}`
}

export function statFile(path: string): IpaFile {
  const stat = FileManager.statSync(path)
  return { path, fileName: fileName(path), bytes: stat?.size ?? 0, modified: stat?.modificationDate ?? 0 }
}

function outputBase(meta: IpaMeta): string {
  const build: string = meta.build && meta.build !== meta.shortVersion ? `(${meta.build})` : ""
  return [meta.name, meta.shortVersion, build].filter(Boolean).join(" ").replace(/[\/:\\]/g, "_").trim()
}

export function outputPath(meta: IpaMeta): string {
  return `${libraryDirectory()}/${outputBase(meta)}-decrypted.ipa`
}

export function patchedOutputPath(meta: IpaMeta): string {
  return `${libraryDirectory()}/${outputBase(meta)}-patched.ipa`
}

export function duplicatePaths(files: IpaFile[]): Set<string> {
  const groups = new Map<string, string[]>()
  for (const file of files) {
    const meta = cachedMeta(file)
    if (!meta) continue
    const key = `${meta.bundleId}|${meta.shortVersion}`
    groups.set(key, [...(groups.get(key) ?? []), file.path])
  }
  return new Set([...groups.values()].filter(paths => paths.length > 1).flat())
}

export function existingOutput(meta: IpaMeta | null): string | null {
  if (!meta) return null
  const patched = patchedOutputPath(meta)
  if (FileManager.existsSync(patched)) return patched
  if (meta.encrypted !== true) return null
  const decrypted = outputPath(meta)
  return FileManager.existsSync(decrypted) ? decrypted : null
}

export interface IpaMeta {
  name: string
  bundleId: string
  shortVersion: string
  build: string
  iconPath: string | null
  encrypted: boolean | null
  netflixSdk: boolean
  mutube: boolean
  platform: IpaPlatform | null
}

export function platformLabel(meta: IpaMeta | null): string | undefined {
  if (meta?.platform === "tvos") return "tvOS"
  if (meta?.platform === "visionos") return "visionOS"
  return undefined
}

export function patchEngineOf(meta: IpaMeta | null): PatchEngine | null {
  if (!meta) return null
  if (meta.netflixSdk) return "netflix"
  if (meta.mutube) return "mutube"
  return null
}

function metaKey(file: IpaFile): string {
  return `${file.path}|${file.bytes}|${file.modified}`
}

function hashOf(text: string): string {
  let hash = 5381
  for (let index = 0; index < text.length; index++) hash = (hash * 33 + text.charCodeAt(index)) | 0
  return (hash >>> 0).toString(16)
}

const META_VERSION = 9

let table: Record<string, IpaMeta> | null = null

function metaTable(): Record<string, IpaMeta> {
  if (table === null) {
    const stored = Storage.get<{ version: number; entries: Record<string, IpaMeta> }>(META_KEY)
    table = stored?.version === META_VERSION ? stored.entries : {}
  }
  return table
}

function saveMetaTable(entries: Record<string, IpaMeta>): void {
  table = entries
  Storage.set(META_KEY, { version: META_VERSION, entries })
}

function storeMeta(file: IpaFile, meta: IpaMeta): void {
  const table = metaTable()
  for (const key of Object.keys(table)) {
    if (key.startsWith(file.path + "|")) delete table[key]
  }
  table[metaKey(file)] = meta
  saveMetaTable(table)
}

function forgetMeta(file: IpaFile): void {
  const table = metaTable()
  const meta = table[metaKey(file)]
  if (meta?.iconPath && FileManager.existsSync(meta.iconPath)) FileManager.removeSync(meta.iconPath)
  delete table[metaKey(file)]
  saveMetaTable(table)
}

export function cachedMeta(file: IpaFile): IpaMeta | null {
  return metaTable()[metaKey(file)] ?? null
}

export function pruneMetaCache(): void {
  const current = new Set([...listSources(), ...listLibrary()].map(metaKey))
  const entries = metaTable()
  const kept: Record<string, IpaMeta> = {}
  for (const [key, meta] of Object.entries(entries)) {
    if (!current.has(key)) continue
    if (meta.iconPath && !FileManager.existsSync(meta.iconPath)) continue
    kept[key] = meta
  }
  if (Object.keys(kept).length !== Object.keys(entries).length) saveMetaTable(kept)

  const dir = iconDirectory()
  if (!FileManager.existsSync(dir)) return
  const used = new Set(Object.values(kept).map(meta => meta.iconPath).filter(Boolean))
  for (const name of FileManager.readDirectorySync(dir)) {
    const path = `${dir}/${name}`
    if (!used.has(path)) FileManager.removeSync(path)
  }
}

function iconPathFor(file: IpaFile): string {
  return `${iconDirectory()}/${hashOf(metaKey(file))}.png`
}

function toMeta(file: IpaFile, raw: RawMeta | null): IpaMeta {
  if (!raw) {
    return {
      name: file.fileName.replace(/\.ipa$/i, ""),
      bundleId: "—",
      shortVersion: "",
      build: "",
      iconPath: null,
      encrypted: null,
      netflixSdk: false,
      mutube: false,
      platform: null,
    }
  }
  return {
    name: raw.name,
    bundleId: raw.bundleId,
    shortVersion: raw.shortVersion,
    build: raw.build,
    iconPath: raw.icon ? iconPathFor(file) : null,
    encrypted: raw.encrypted,
    netflixSdk: raw.netflixSdk,
    mutube: raw.mutube,
    platform: raw.platform ?? null,
  }
}

interface Pending {
  file: IpaFile
  resolve: (meta: IpaMeta) => void
}

let pending: Pending[] = []
const inflight = new Map<string, Promise<IpaMeta>>()

async function flush(): Promise<void> {
  const batch = pending
  pending = []
  let raws: (RawMeta | null)[] = []
  try {
    raws = await readMeta(batch.map(({ file }) => ({ ipa: file.path, icon: iconPathFor(file) })))
  } catch {}
  batch.forEach(({ file, resolve }, index) => {
    const meta = toMeta(file, raws[index] ?? null)
    storeMeta(file, meta)
    inflight.delete(metaKey(file))
    resolve(meta)
  })
}

export function loadMeta(file: IpaFile): Promise<IpaMeta> {
  const cached = cachedMeta(file)
  if (cached) return Promise.resolve(cached)
  const key = metaKey(file)
  const running = inflight.get(key)
  if (running) return running
  const request = new Promise<IpaMeta>(resolve => {
    if (pending.length === 0) setTimeout(() => void flush(), 0)
    pending.push({ file, resolve })
  })
  inflight.set(key, request)
  return request
}
