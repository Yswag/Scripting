import type { UploadTree } from "../rsd"
import { fileSize, ZIP_DEFLATED, ZIP_STORED, type FileRange, type ZipEntry } from "../util"

export type ContentSource =
  | { kind: "zip", archive: string, entry: ZipEntry }
  | { kind: "file", local: string }

export interface ContentFile {
  path: string
  size: number
  source: ContentSource
}

export interface InstallContents {
  directories: string[]
  files: ContentFile[]
}

export interface ContentsShape {
  files: number
  bytes: number
}

export const NO_CONTENTS: InstallContents = { directories: [], files: [] }

function manager(): any {
  return (globalThis as any).FileManager
}

function parentsOf(path: string, into: Set<string>): void {
  for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1)) into.add(path.slice(0, at))
}

function bundlePrefix(bundleName: string): string {
  return `Payload/${bundleName}/`
}

function archivedPaths(entries: ZipEntry[], bundleName: string): ZipEntry[] {
  const prefix = bundlePrefix(bundleName)
  return entries.filter(entry => entry.type === "file" && entry.path.startsWith(prefix))
}

export function shapeOf(entries: ZipEntry[], bundleName: string): ContentsShape {
  const files = archivedPaths(entries, bundleName)
  return { files: files.length, bytes: files.reduce((sum, entry) => sum + entry.size, 0) }
}

export function archivedContents(
  archive: string, entries: ZipEntry[], bundleName: string, keep: (relative: string) => boolean,
): InstallContents {
  const prefix = bundlePrefix(bundleName)
  const directories = new Set<string>()
  const files: ContentFile[] = []
  for (const entry of entries) {
    if (!entry.path.startsWith(prefix)) continue
    const relative = entry.path.slice(prefix.length).replace(/\/+$/, "")
    if (relative === "") continue
    if (entry.type === "directory") {
      directories.add(relative)
      parentsOf(relative, directories)
      continue
    }
    if (entry.type !== "file" || !keep(relative)) continue
    files.push({ path: relative, size: entry.size, source: { kind: "zip", archive, entry } })
    parentsOf(relative, directories)
  }
  return { directories: [...directories].sort(), files }
}

export function signedContents(appPath: string, head: InstallContents): InstallContents {
  const files = manager()
  const taken = new Set(head.files.map(file => file.path))
  const made = new Set(head.directories)
  const directories: string[] = []
  const fresh: ContentFile[] = []
  const visit = (relative: string) => {
    const absolute = relative === "" ? appPath : `${appPath}/${relative}`
    for (const name of (files.readDirectorySync(absolute) as string[]).slice().sort()) {
      if (name === "." || name === "..") continue
      const child = relative === "" ? name : `${relative}/${name}`
      const local = `${appPath}/${child}`
      if (files.isDirectorySync(local)) {
        if (!made.has(child)) directories.push(child)
        visit(child)
      } else if (!taken.has(child)) {
        fresh.push({ path: child, size: fileSize(local), source: { kind: "file", local } })
      }
    }
  }
  visit("")
  return { directories, files: fresh }
}

export function unaccounted(entries: ZipEntry[], bundleName: string, head: InstallContents, tail: InstallContents): string[] {
  const prefix = bundlePrefix(bundleName)
  const present = new Set([...head.files, ...tail.files].map(file => file.path))
  return archivedPaths(entries, bundleName)
    .map(entry => entry.path.slice(prefix.length))
    .filter(path => !present.has(path) && !path.split("/").some(part => part === "_CodeSignature" || part === "CodeResources"))
}

export function contentRanges(file: ContentFile): FileRange[] {
  const source = file.source
  if (source.kind === "file") return [{ path: source.local, offset: 0, length: file.size }]
  const { entry } = source
  const range: FileRange = { path: source.archive, offset: entry.dataOffset, length: entry.compressedSize }
  if (entry.method === ZIP_STORED) return [range]
  if (entry.method === ZIP_DEFLATED) return [{ ...range, inflate: { size: entry.size, crc: entry.crc } }]
  throw new Error(`install: ${entry.path} is compressed with method ${entry.method}, which nothing here can read`)
}

export function contentsTree(remoteRoot: string, contents: InstallContents, withRoot: boolean): UploadTree {
  const remote = (relative: string) => `${remoteRoot}/${relative}`
  return {
    directories: [...(withRoot ? [remoteRoot] : []), ...contents.directories.map(remote)],
    files: contents.files.map(file => ({ remotePath: remote(file.path), ranges: contentRanges(file) })),
  }
}
