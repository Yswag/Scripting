/**
 * IPA unpacking: an archive in, `Payload/<name>.app` out.
 *
 * Everything goes through the `FileManager` namespace — `existsSync`, `readDirectorySync`,
 * `removeSync`, `unzip`. There is no instance API here (`FileManager.iCloud()`, `joinPath`, `mkdir`,
 * `listDirectory` do not exist in this runtime), and the path helpers are properties, not calls.
 */
import { fromBase64 } from "./bytes"
import { crc32Files, fileSize, type FileRange } from "./file"
import { readZipDirectory, type ZipEntry } from "./zip-index"
import { asDict, parsePlist, str, type PlistDict } from "./plist"
import { platformFromInfoName, type AppPlatform } from "./platform"
import { pythonHeld, pythonHosted, runPython, type PythonRunner } from "./python"

export interface IpaManifest {
  identifier: string | null
  version: string | null
  name: string | null
  guestIdentifier: string | null
  platforms: AppPlatform[]
}

export function platformsOfInfoPlist(info: PlistDict): AppPlatform[] {
  const platforms: AppPlatform[] = []
  const add = (name: unknown): void => {
    if (typeof name !== "string") return
    const platform = platformFromInfoName(name)
    if (platform !== null && !platforms.includes(platform)) platforms.push(platform)
  }
  const supported = info.CFBundleSupportedPlatforms
  if (Array.isArray(supported)) supported.forEach(add)
  if (platforms.length === 0) add(info.DTPlatformName)
  return platforms
}

export const SIDE_STORE_GUEST_INFO = "Frameworks/SideStoreApp.framework/Info.plist"

export function manifestFromPlists(info: PlistDict, guest: PlistDict | null): IpaManifest {
  return {
    identifier: str(info, "CFBundleIdentifier") ?? null,
    version: str(info, "CFBundleShortVersionString") ?? null,
    name: str(info, "CFBundleDisplayName") ?? str(info, "CFBundleName") ?? null,
    guestIdentifier: guest === null ? null : str(guest, "CFBundleIdentifier") ?? null,
    platforms: platformsOfInfoPlist(info),
  }
}

export function readUnpackedManifest(appPath: string): IpaManifest {
  const manager = fm()
  const read = (path: string): PlistDict => {
    const raw = manager.readAsBytesSync(path)
    return asDict(parsePlist(raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer)))
  }
  const guestPath = `${appPath}/${SIDE_STORE_GUEST_INFO}`
  return manifestFromPlists(read(`${appPath}/Info.plist`), manager.existsSync(guestPath) ? read(guestPath) : null)
}

const MANIFEST_MARK = "@manifest "

export function ipaManifestScript(ipaPath: string): string {
  return [
    "import base64, json, re, zipfile",
    "APP_INFO = re.compile(r\"^Payload/[^/]+\\.app/Info\\.plist$\")",
    "result = {}",
    "try:",
    `    with zipfile.ZipFile(${JSON.stringify(ipaPath)}) as archive:`,
    "        names = archive.namelist()",
    "        info = next(name for name in names if APP_INFO.match(name))",
    "        result[\"info\"] = base64.b64encode(archive.read(info)).decode()",
    `        guest = info[:-len("Info.plist")] + ${JSON.stringify(SIDE_STORE_GUEST_INFO)}`,
    "        if guest in names:",
    "            result[\"guest\"] = base64.b64encode(archive.read(guest)).decode()",
    "except Exception as problem:",
    "    result[\"error\"] = str(problem)",
    `print(${JSON.stringify(MANIFEST_MARK)} + json.dumps(result))`,
  ].join("\n")
}

function plistFromBase64(encoded: unknown): PlistDict | null {
  if (typeof encoded !== "string") return null
  return asDict(parsePlist(fromBase64(encoded)))
}

export function parseIpaManifestOutput(output: string): IpaManifest | null {
  const line = output.split("\n").reverse().find(candidate => candidate.startsWith(MANIFEST_MARK))
  if (line === undefined) return null
  try {
    const parsed = JSON.parse(line.slice(MANIFEST_MARK.length))
    const info = plistFromBase64(parsed?.info)
    if (info === null) return null
    return manifestFromPlists(info, plistFromBase64(parsed?.guest))
  } catch {
    return null
  }
}

export async function readIpaManifest(
  ipaPath: string, run: PythonRunner | null = pythonHosted() || typeof (globalThis as any).Python?.run === "function" ? runPython : null,
): Promise<IpaManifest | null> {
  if (run === null || (pythonHeld() && !pythonHosted())) return null
  try {
    const result = await run(ipaManifestScript(ipaPath))
    return result.exitCode === 0 ? parseIpaManifestOutput(result.output) : null
  } catch {
    return null
  }
}

export interface UnpackedIpa {
  /** The `.app` bundle directory, `Payload/<name>.app` inside `workDir`. */
  appPath: string
  /** The bundle's file name, extension included: `"SideStore.app"`. */
  bundleName: string
  /** The directory it was unpacked into. */
  workDir: string
}

const UNPACK_LIMITS = { entries: 1_000_000, bytes: 64 * 1024 * 1024 * 1024, ratio: 100_000 }

function archive(): any {
  const value: any = (globalThis as any).Archive
  if (value === undefined) throw new Error("ipas: this build has no Archive")
  return value
}

function fm(): any {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new Error("ipas: this build has no FileManager")
  return manager
}

/** Everything this app writes under `tmp` lives here, so one sweep can reclaim all of it. */
export function temporaryRoot(): string {
  return `${fm().temporaryDirectory}/signet`
}

export function unpackDirectory(): string {
  return `${temporaryRoot()}/unpack`
}

export function archiveDirectory(): string {
  return `${temporaryRoot()}/ipa`
}

/** Where a downloaded archive lands. Same-named downloads replace each other. */
export function archivePath(name: string): string {
  const manager = fm()
  const directory = archiveDirectory()
  manager.createDirectorySync(directory, true)
  return `${directory}/${name.replace(/^\/+/, "")}`
}

/** A private copy of an archive the person picked, which the install step then owns. */
export function importedArchivePath(stamp: number): string {
  return archivePath(`import-${stamp}.ipa`)
}

/** Drops the unpacked bundle; the archive it came from is left alone for a retry. */
export function removeUnpackedDirectory(): void {
  const manager = fm()
  const directory = unpackDirectory()
  if (manager.existsSync(directory)) manager.removeSync(directory)
}

const LEGACY_NAMES = [
  "sideinstaller",
  "sideinstaller-install", "sideinstaller-describe-test", "sideinstaller-short-test",
  "sideinstaller-stager-test", "sideinstaller-uploader-test.bin",
]

function legacyTemporaryPaths(manager: any): string[] {
  const tmp = manager.temporaryDirectory
  return (manager.readDirectorySync(tmp) as string[])
    .filter(name => LEGACY_NAMES.includes(name) || /^sideinstaller-import-.+\.ipa$/.test(name))
    .map(name => `${tmp}/${name}`)
}

/**
 * Removes every temporary file this app owns, and reports how many it removed.
 *
 * Safe only while nothing is in flight: the archive an install is running on lives here too.
 */
export function sweepTemporary(): number {
  const manager = fm()
  const root = temporaryRoot()
  let removed = 0
  if (manager.existsSync(root)) {
    removed += (manager.readDirectorySync(root, true) as string[]).length
    manager.removeSync(root)
  }
  for (const path of legacyTemporaryPaths(manager)) {
    manager.removeSync(path)
    removed++
  }
  return removed
}

/** The `.app` directories directly under `Payload/`. A real IPA has exactly one. */
function appBundlesIn(manager: any, payloadDir: string): string[] {
  return (manager.readDirectorySync(payloadDir) as string[])
    .filter(name => name.endsWith(".app"))
    .filter(name => manager.isDirectorySync(`${payloadDir}/${name}`))
    .sort()
}

/**
 * Unpacks an IPA into `workDir` and returns the bundle inside it.
 *
 * The work directory is emptied first: contents left by an earlier run would shadow the archive,
 * and a stale `Payload/` reads exactly like this run's output. Whatever `workDir` holds is
 * disposable, so it is removed rather than added to.
 *
 * The archive is not validated beyond having a `Payload/` with one `.app` in it — this is a
 * `.ipa`, not a general-purpose unzipper.
 */
export async function unpackIpa(ipaPath: string, workDir: string): Promise<UnpackedIpa> {
  const manager = fm()

  if (!manager.existsSync(ipaPath)) {
    throw new Error(`unpackIpa: no archive at ${ipaPath}`)
  }
  if (manager.existsSync(workDir)) manager.removeSync(workDir)
  const parent = workDir.slice(0, workDir.lastIndexOf("/"))
  if (parent !== "" && !manager.existsSync(parent)) manager.createDirectorySync(parent, true)

  await archive().extractZip({
    sourcePath: ipaPath,
    destinationPath: workDir,
    maxEntries: UNPACK_LIMITS.entries,
    maxEntryUncompressedBytes: UNPACK_LIMITS.bytes,
    maxUncompressedBytes: UNPACK_LIMITS.bytes,
    maxExpansionRatio: UNPACK_LIMITS.ratio,
  })

  const payloadDir = `${workDir}/Payload`
  if (!manager.existsSync(payloadDir)) {
    throw new Error(`unpackIpa: ${ipaPath} has no Payload directory`)
  }

  const bundles = appBundlesIn(manager, payloadDir)
  if (bundles.length === 0) {
    throw new Error(`unpackIpa: ${ipaPath} has no .app bundle in Payload/`)
  }
  if (bundles.length > 1) {
    // Not a decision to make here: an archive with two applications in it is not a build of one.
    throw new Error(`unpackIpa: ${ipaPath} has ${bundles.length} .app bundles in Payload/ — ${bundles.join(", ")}`)
  }

  return {
    appPath: `${payloadDir}/${bundles[0]}`,
    bundleName: bundles[0],
    workDir,
  }
}

export interface ArchiveRecord {
  name: string
  method: number
  crc: number
  compressedSize: number
  size: number
  offset: number
}

export interface ArchiveHeadOptions {
  source: string
  bundleName: string
  kept: string[]
  entries?: ZipEntry[]
}

export interface ArchiveHead {
  ranges: FileRange[]
  records: ArchiveRecord[]
  bytes: number
}

export interface ArchiveTailOptions {
  appPath: string
  bundleName: string
  head: ArchiveHead
  fresh: string[]
  glue: string
}

export interface ArchiveTail {
  ranges: FileRange[]
  bytes: number
  written: number
  glue: string
}

const ZIP_LIMIT = 0xFFFFFFFF
const LOCAL_SIGNATURE = 0x04034b50
const CENTRAL_SIGNATURE = 0x02014b50
const END_SIGNATURE = 0x06054b50
const DOS_EPOCH_DATE = 0x21
const REGULAR_FILE_ATTRIBUTES = (0o100644 << 16) >>> 0

function prefixOf(bundleName: string): string {
  return `Payload/${bundleName}/`
}

function appendRange(ranges: FileRange[], path: string, offset: number, length: number): void {
  if (length === 0) return
  const last = ranges[ranges.length - 1]
  if (last !== undefined && last.path === path && last.offset + last.length === offset) last.length += length
  else ranges.push({ path, offset, length })
}

export function planIpaHead(options: ArchiveHeadOptions): ArchiveHead {
  const prefix = prefixOf(options.bundleName)
  const kept = new Set(options.kept)
  const ranges: FileRange[] = []
  const records: ArchiveRecord[] = []
  let position = 0
  for (const entry of options.entries ?? readZipDirectory(options.source)) {
    if (entry.type === "directory" || !entry.path.startsWith(prefix) || !kept.has(entry.path.slice(prefix.length))) continue
    const span = entry.dataOffset - entry.headerOffset + entry.compressedSize
    records.push({
      name: entry.path, method: entry.method, crc: entry.crc,
      compressedSize: entry.compressedSize, size: entry.size, offset: position,
    })
    appendRange(ranges, options.source, entry.headerOffset, span)
    position += span
  }
  return { ranges, records, bytes: position }
}

class GlueWriter {
  private readonly chunks: Uint8Array[] = []
  length = 0

  write(bytes: Uint8Array): number {
    const at = this.length
    this.chunks.push(bytes)
    this.length += bytes.length
    return at
  }

  bytes(): Uint8Array {
    const out = new Uint8Array(this.length)
    let at = 0
    for (const chunk of this.chunks) {
      out.set(chunk, at)
      at += chunk.length
    }
    return out
  }
}

const encoder = new TextEncoder()

function localHeader(name: Uint8Array, crc: number, size: number): Uint8Array {
  const out = new Uint8Array(30 + name.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, LOCAL_SIGNATURE, true)
  view.setUint16(4, 20, true)
  view.setUint16(12, DOS_EPOCH_DATE, true)
  view.setUint32(14, crc, true)
  view.setUint32(18, size, true)
  view.setUint32(22, size, true)
  view.setUint16(26, name.length, true)
  out.set(name, 30)
  return out
}

function centralHeader(name: Uint8Array, record: ArchiveRecord): Uint8Array {
  const out = new Uint8Array(46 + name.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, CENTRAL_SIGNATURE, true)
  view.setUint16(4, 20, true)
  view.setUint16(6, 20, true)
  view.setUint16(10, record.method, true)
  view.setUint16(14, DOS_EPOCH_DATE, true)
  view.setUint32(16, record.crc, true)
  view.setUint32(20, record.compressedSize, true)
  view.setUint32(24, record.size, true)
  view.setUint16(28, name.length, true)
  view.setUint32(38, REGULAR_FILE_ATTRIBUTES, true)
  view.setUint32(42, record.offset, true)
  out.set(name, 46)
  return out
}

function endRecord(count: number, directorySize: number, directoryStart: number): Uint8Array {
  const out = new Uint8Array(22)
  const view = new DataView(out.buffer)
  view.setUint32(0, END_SIGNATURE, true)
  view.setUint16(8, count, true)
  view.setUint16(10, count, true)
  view.setUint32(12, directorySize, true)
  view.setUint32(16, directoryStart, true)
  return out
}

export async function planIpaTail(options: ArchiveTailOptions): Promise<ArchiveTail> {
  const prefix = prefixOf(options.bundleName)
  const copied = new Set(options.head.records.map(record => record.name.slice(prefix.length)))
  const fresh = [...options.fresh].sort()
  for (const relative of fresh) {
    if (copied.has(relative)) throw new Error(`ipa: ${relative} is both copied and written`)
  }
  const paths = fresh.map(relative => `${options.appPath}/${relative}`)
  const crcs = await crc32Files(paths)

  const glue = new GlueWriter()
  const ranges: FileRange[] = []
  const records = [...options.head.records]
  let position = options.head.bytes
  fresh.forEach((relative, index) => {
    const path = paths[index]
    const size = fileSize(path)
    const crc = crcs.get(path)! >>> 0
    const header = localHeader(encoder.encode(prefix + relative), crc, size)
    appendRange(ranges, options.glue, glue.write(header), header.length)
    appendRange(ranges, path, 0, size)
    records.push({ name: prefix + relative, method: 0, crc, compressedSize: size, size, offset: position })
    position += header.length + size
  })
  if (position > ZIP_LIMIT || records.length > 0xffff) throw new Error("ipa: the archive would need zip64")

  const directoryStart = position
  const tail = glue.length
  for (const record of records) glue.write(centralHeader(encoder.encode(record.name), record))
  glue.write(endRecord(records.length, glue.length - tail, directoryStart))
  appendRange(ranges, options.glue, tail, glue.length - tail)
  position += glue.length - tail

  fm().writeAsBytesSync(options.glue, glue.bytes())
  return { ranges, bytes: position, written: fresh.length, glue: options.glue }
}
