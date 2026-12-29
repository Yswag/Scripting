import { sha1 } from "../crypto"
import { encodeUtf8, toHex } from "../encoding"
import { DEFAULT_OUTPUT_ROOT } from "../paths"

export interface OutputLocation {
  readonly directory: string
  readonly bookmark: string | null
}

export interface OutputFolder {
  root: string
  indexDirectory: string
}

interface OwnRoot {
  scheme: string
  directory: () => string | null
}

const BOOKMARK_NAME = "AMRip"
const ICLOUD_DRIVE = "com~apple~CloudDocs"

const OWN_ROOTS: OwnRoot[] = [
  { scheme: "documents:", directory: () => FileManager.documentsDirectory },
  { scheme: "group:", directory: () => FileManager.appGroupDocumentsDirectory },
  { scheme: "icloud:", directory: () => FileManager.isiCloudEnabled ? FileManager.iCloudDocumentsDirectory : null },
]

function comparable(path: string): string {
  return path.replace(/\/{2,}/g, "/").replace(/^\/private(?=\/var\/)/, "").replace(/\/$/, "")
}

function storedPath(path: string): string | null {
  const target = comparable(path)
  for (const { scheme, directory } of OWN_ROOTS) {
    const root = directory()
    if (root === null) continue
    const base = comparable(root)
    if (target === base || target.startsWith(`${base}/`)) return scheme + target.slice(base.length + 1)
  }
  return null
}

function ownPath(stored: string): string | null {
  const own = OWN_ROOTS.find(({ scheme }) => stored.startsWith(scheme))
  const root = own?.directory() ?? null
  if (own === undefined || root === null) return null
  const relative = stored.slice(own.scheme.length)
  const base = root.replace(/\/+$/, "")
  return relative === "" ? base : `${base}/${relative}`
}

export const DEFAULT_OUTPUT: OutputLocation = { directory: storedPath(DEFAULT_OUTPUT_ROOT) ?? DEFAULT_OUTPUT_ROOT, bookmark: null }

export function outputLocationOf(path: string, bookmark: string): OutputLocation {
  const own = storedPath(path)
  return own === null ? { directory: path, bookmark } : { directory: own, bookmark: null }
}

export function parseOutput(value: any): OutputLocation {
  const directory = value?.directory
  const bookmark = value?.bookmark
  if (typeof directory !== "string" || directory === "") return DEFAULT_OUTPUT
  return { directory, bookmark: typeof bookmark === "string" && bookmark !== "" ? bookmark : null }
}

export function isDefaultOutput({ directory, bookmark }: OutputLocation): boolean {
  return directory === DEFAULT_OUTPUT.directory && bookmark === null
}

export function unusedBookmarkName(exists: (name: string) => boolean = name => FileManager.bookmarkExists(name)): string {
  let name = BOOKMARK_NAME
  for (let index = 2; exists(name); index += 1) name = `${BOOKMARK_NAME} ${index}`
  return name
}

export function locateOutput(
  location: OutputLocation,
  bookmarkedPath: (name: string) => string | null = name => FileManager.bookmarkedPath(name),
): OutputFolder | null {
  if (isDefaultOutput(location)) return { root: DEFAULT_OUTPUT_ROOT, indexDirectory: `${DEFAULT_OUTPUT_ROOT}/.library` }
  const external = location.bookmark === null ? null : bookmarkedPath(location.bookmark) ?? null
  const root = location.bookmark === null
    ? ownPath(location.directory)
    : external !== null && FileManager.existsSync(external) ? external.replace(/\/+$/, "") : null
  if (root === null) return null
  return { root, indexDirectory: `${DEFAULT_OUTPUT_ROOT}/.library/locations/${toHex(sha1(encodeUtf8(location.directory)))}` }
}

export function outputName({ directory }: OutputLocation, root: string | null): string {
  const path = root ?? directory.replace(/^[a-z]+:/, "")
  const name = path.split("/").filter(part => part !== "").pop() ?? "Documents"
  return name === ICLOUD_DRIVE ? "iCloud Drive" : name
}
