import { Path } from "scripting"
import { DEFAULT_PACING, DEFAULT_TEMPLATE, normalizePacing } from "../download"
import type { AudioQuality, DuplicateMode, PacingPlan } from "../download"

export interface Settings {
  quality: AudioQuality
  template: string
  outputDirectory: string
  outputBookmark: string
  onDuplicate: DuplicateMode
  concurrency: number
  pacingEnabled: boolean
  pacing: PacingPlan
}

export const DEFAULT_OUTPUT_ROOT: string = Path.join(FileManager.documentsDirectory, "SpotiRip")
export const QUALITY_CHOICES: AudioQuality[] = ["best", "flac", "ogg320", "ogg160", "aac"]
export const DUPLICATE_CHOICES: DuplicateMode[] = ["skip", "replace", "new"]

const STORAGE_KEY: string = "settings"
const SETTINGS_VERSION: number = 3
const VERSION_1_TEMPLATE: string = "{artist}/{album}/{track} - {title}.{ext}"
const VERSION_2_PACING: Readonly<PacingPlan> = {
  minSeconds: 10,
  maxSeconds: 20,
  longEnabled: true,
  longEvery: 7,
  longMinSeconds: 40,
  longMaxSeconds: 140,
}

interface PathRoot {
  scheme: string
  directory: string
  container: RegExp
}

const PATH_ROOTS: PathRoot[] = [
  {
    scheme: "documents:",
    directory: FileManager.documentsDirectory,
    container: /^\/var\/mobile\/Containers\/Data\/Application\/[0-9A-Fa-f-]{36}\/Documents(?=\/|$)/,
  },
  {
    scheme: "group:",
    directory: FileManager.appGroupDocumentsDirectory,
    container: /^\/var\/mobile\/Containers\/Shared\/AppGroup\/[0-9A-Fa-f-]{36}\/Documents(?=\/|$)/,
  },
]

function comparablePath(path: string): string {
  return path.replace(/^\/private(?=\/var\/)/, "").replace(/\/+$/, "")
}

function joinRoot(root: PathRoot, relative: string): string {
  const clean: string = relative.replace(/^\/+/, "")
  return clean === "" ? root.directory : Path.join(root.directory, clean)
}

export function toStoredPath(path: string): string {
  const target: string = comparablePath(path)
  for (const root of PATH_ROOTS) {
    const base: string = comparablePath(root.directory)
    if (target === base || target.startsWith(base + "/")) return root.scheme + target.slice(base.length + 1)
  }
  return path
}

export function fromStoredPath(stored: string): string {
  for (const root of PATH_ROOTS) {
    if (stored.startsWith(root.scheme)) return joinRoot(root, stored.slice(root.scheme.length))
  }
  if (FileManager.existsSync(stored)) return stored
  const target: string = comparablePath(stored)
  for (const root of PATH_ROOTS) {
    const match: RegExpExecArray | null = root.container.exec(target)
    if (match === null) continue
    const current: string = joinRoot(root, target.slice(match[0].length))
    if (current === DEFAULT_OUTPUT_ROOT || FileManager.existsSync(current)) return current
  }
  return stored
}

export type OutputLocation = Pick<Settings, "outputDirectory" | "outputBookmark">

export const DEFAULT_OUTPUT: Readonly<OutputLocation> = { outputDirectory: DEFAULT_OUTPUT_ROOT, outputBookmark: "" }

function isOwnDirectory(path: string): boolean {
  const roots: string[] = PATH_ROOTS.map((root: PathRoot): string => root.directory)
  if (FileManager.isiCloudEnabled) roots.push(FileManager.iCloudDocumentsDirectory)
  const target: string = comparablePath(path)
  return roots.map(comparablePath).some((base: string): boolean => target === base || target.startsWith(base + "/"))
}

export function outputLocationOf(path: string, bookmark: string): OutputLocation {
  return { outputDirectory: path, outputBookmark: isOwnDirectory(path) ? "" : bookmark }
}

export function unusedBookmarkName(
  exists: (name: string) => boolean = (name: string): boolean => FileManager.bookmarkExists(name),
): string {
  let name: string = "SpotiRip"
  for (let index = 2; exists(name); index += 1) name = "SpotiRip " + String(index)
  return name
}

export function resolveOutputDirectory(
  location: OutputLocation,
  bookmarkedPath: (name: string) => string | null = (name: string): string | null => FileManager.bookmarkedPath(name),
): string | null {
  if (location.outputBookmark === "" && isOwnDirectory(location.outputDirectory)) return location.outputDirectory
  const path: string | null = location.outputBookmark !== "" ? bookmarkedPath(location.outputBookmark) : location.outputDirectory
  return path !== null && FileManager.existsSync(path) ? path : null
}

function defaultSettings(): Settings {
  return {
    quality: "best",
    template: DEFAULT_TEMPLATE,
    ...DEFAULT_OUTPUT,
    onDuplicate: "skip",
    concurrency: 2,
    pacingEnabled: true,
    pacing: { ...DEFAULT_PACING },
  }
}

function sanitize(raw: Record<string, unknown>): Settings {
  const fallback: Settings = defaultSettings()
  const quality: AudioQuality = QUALITY_CHOICES.includes(raw.quality as AudioQuality) ? raw.quality as AudioQuality : fallback.quality
  const onDuplicate: DuplicateMode = DUPLICATE_CHOICES.includes(raw.onDuplicate as DuplicateMode) ? raw.onDuplicate as DuplicateMode : fallback.onDuplicate
  const template: string = typeof raw.template === "string" && raw.template.trim() !== "" ? raw.template : fallback.template
  const storedDirectory: string = typeof raw.outputDirectory === "string" ? raw.outputDirectory.trim() : ""
  const outputBookmark: string = typeof raw.outputBookmark === "string" && storedDirectory !== "" ? raw.outputBookmark : ""
  const outputDirectory: string = storedDirectory === "" ? fallback.outputDirectory : outputBookmark !== "" ? storedDirectory : fromStoredPath(storedDirectory)
  const concurrencyRaw: number = typeof raw.concurrency === "number" ? raw.concurrency : fallback.concurrency
  const concurrency: number = Number.isInteger(concurrencyRaw) && concurrencyRaw >= 1 && concurrencyRaw <= 3 ? concurrencyRaw : fallback.concurrency
  const pacingEnabled: boolean = typeof raw.pacingEnabled === "boolean" ? raw.pacingEnabled : fallback.pacingEnabled
  return { quality, template, outputDirectory, outputBookmark, onDuplicate, concurrency, pacingEnabled, pacing: normalizePacing(raw.pacing) }
}

function isVersion2Pacing(raw: unknown): boolean {
  const plan: PacingPlan = normalizePacing(raw)
  return (Object.keys(VERSION_2_PACING) as Array<keyof PacingPlan>)
    .every((name: keyof PacingPlan): boolean => plan[name] === VERSION_2_PACING[name])
}

export function readStoredSettings(stored: Record<string, unknown>): Settings {
  const version: number = typeof stored.version === "number" ? stored.version : 1
  const upgraded: Record<string, unknown> = { ...stored }
  if (version < 2 && stored.template === VERSION_1_TEMPLATE) upgraded.template = DEFAULT_TEMPLATE
  if (version < 3) {
    upgraded.pacingEnabled = true
    if (isVersion2Pacing(stored.pacing)) upgraded.pacing = DEFAULT_PACING
  }
  return sanitize(upgraded)
}

export function loadSettings(): Settings {
  const stored = Storage.get<Record<string, unknown>>(STORAGE_KEY)
  return readStoredSettings(stored !== null && typeof stored === "object" ? stored : {})
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const current: Settings = loadSettings()
  const next: Settings = sanitize({ ...current, ...patch })
  Storage.set(STORAGE_KEY, { ...next, version: SETTINGS_VERSION, outputDirectory: toStoredPath(next.outputDirectory) })
  return next
}
