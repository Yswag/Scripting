import { digestFile, extractZipEntries, readZipDirectory, str, type FileDigests, type PlistDict, type ZipEntry } from "../util"
import {
  BundleError, CODE_BUNDLE_PARENTS, comparePaths, readPlistFile, type BundleSource, type InspectedBundle,
} from "./bundle"

const SEAL_DIRECTORY = "_CodeSignature"
const ENVELOPE = "CodeResources"
const ENVELOPE_PATH = `${SEAL_DIRECTORY}/${ENVELOPE}`

export class ArchiveSourceUnsupportedError extends BundleError {
  constructor(message: string) {
    super(message)
    this.name = "ArchiveSourceUnsupportedError"
  }
}

export interface ArchiveSourceStats {
  extractedFiles: number
  extractedBytes: number
  reusedFiles: number
  reusedBytes: number
}

interface ArchiveBundle {
  layout: InspectedBundle
  reusable: Map<string, FileDigests>
}

interface Partition {
  files: string[]
  nested: string[]
}

function sealedAway(relative: string): boolean {
  return relative.split("/").some(part => part === SEAL_DIRECTORY || part === ENVELOPE)
}

function within(path: string, directory: string): boolean {
  return path.startsWith(`${directory}/`)
}

function partition(files: Map<string, ZipEntry>, bundle: string): Partition {
  const prefix = bundle === "" ? "" : `${bundle}/`
  const own: string[] = []
  for (const path of files.keys()) if (path.startsWith(prefix)) own.push(path.slice(prefix.length))
  const present = new Set(own)

  const candidates = new Set<string>()
  for (const path of own) {
    const parts = path.split("/")
    for (let depth = 2; depth < parts.length; depth++) {
      if (!CODE_BUNDLE_PARENTS.includes(parts[depth - 2])) continue
      const directory = parts.slice(0, depth).join("/")
      if (present.has(`${directory}/Info.plist`)) candidates.add(directory)
    }
  }
  const nested: string[] = []
  for (const directory of [...candidates].sort((a, b) => a.length - b.length || comparePaths(a, b))) {
    if (sealedAway(directory)) continue
    if (nested.some(outer => within(directory, outer))) continue
    nested.push(directory)
  }
  const kept = own.filter(path => !sealedAway(path) && !nested.some(directory => within(path, directory)))
  return { files: kept, nested: nested.sort() }
}

function dictOf(value: unknown): PlistDict {
  return value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Uint8Array)
    ? value as PlistDict
    : {}
}

export function sealedDigests(envelope: PlistDict): (path: string) => FileDigests | null {
  const files = dictOf(envelope.files)
  const files2 = dictOf(envelope.files2)
  return path => {
    const entry = dictOf(files2[path])
    const legacy = files[path]
    const sha1 = entry.hash ?? (legacy instanceof Uint8Array ? legacy : dictOf(legacy).hash)
    const sha256 = entry.hash2
    if (!(sha1 instanceof Uint8Array) || sha1.length !== 20) return null
    if (!(sha256 instanceof Uint8Array) || sha256.length !== 32) return null
    return { sha1, sha256 }
  }
}

export class ArchiveSource implements BundleSource {
  private constructor(
    readonly workDir: string,
    readonly appPath: string,
    readonly bundleName: string,
    readonly extracted: string[],
    readonly entries: ZipEntry[],
    readonly stats: ArchiveSourceStats,
    private readonly bundles: Map<string, ArchiveBundle>,
  ) { }

  static async open(ipaPath: string, workDir: string): Promise<ArchiveSource> {
    const entries = readZipDirectory(ipaPath)
    const apps = entries.filter(entry => entry.type === "file" && /^Payload\/[^/]+\.app\/Info\.plist$/.test(entry.path))
    if (apps.length !== 1) {
      throw new BundleError(`${ipaPath} has ${apps.length} application bundles in Payload/, not one`)
    }
    const bundleName = apps[0].path.split("/")[1]
    const appRoot = `Payload/${bundleName}`

    const files = new Map<string, ZipEntry>()
    for (const entry of entries) {
      if (!entry.path.startsWith(`${appRoot}/`)) continue
      if (entry.type === "symlink") throw new ArchiveSourceUnsupportedError(`${entry.path} is a symbolic link`)
      if (entry.type === "file") files.set(entry.path.slice(appRoot.length + 1), entry)
    }

    const partitions = new Map<string, Partition>()
    const visit = (bundle: string) => {
      const found = partition(files, bundle)
      partitions.set(bundle, found)
      for (const nested of found.nested) visit(bundle === "" ? nested : `${bundle}/${nested}`)
    }
    visit("")

    const manager: any = (globalThis as any).FileManager
    if (manager.existsSync(workDir)) manager.removeSync(workDir)
    manager.createDirectorySync(workDir, true)

    const inBundle = (bundle: string, relative: string) => bundle === "" ? relative : `${bundle}/${relative}`
    const embedded = new Map<string, string[]>()
    const first: string[] = []
    for (const [bundle, found] of partitions) {
      first.push(inBundle(bundle, "Info.plist"))
      if (files.has(inBundle(bundle, ENVELOPE_PATH))) first.push(inBundle(bundle, ENVELOPE_PATH))
      const inner = found.files.filter(path => /\.[^/]+\/Info\.plist$/.test(path))
      embedded.set(bundle, inner)
      for (const path of inner) first.push(inBundle(bundle, path))
    }
    await extractZipEntries(ipaPath, first.map(path => `${appRoot}/${path}`), workDir)

    const appPath = `${workDir}/${appRoot}`
    const bundles = new Map<string, ArchiveBundle>()
    const second: string[] = []
    const stats: ArchiveSourceStats = { extractedFiles: 0, extractedBytes: 0, reusedFiles: 0, reusedBytes: 0 }
    for (const [bundle, found] of partitions) {
      const bundlePath = bundle === "" ? appPath : `${appPath}/${bundle}`
      const executableName = str(readPlistFile(`${bundlePath}/Info.plist`), "CFBundleExecutable")
      if (executableName === undefined) throw new BundleError(`${bundlePath}/Info.plist has no CFBundleExecutable`)

      const resources = found.files.filter(path => path !== executableName).sort(comparePaths)
      const libraries = resources.filter(path => path.endsWith(".dylib")).sort()
      const sizes = new Map<string, number>()
      for (const path of resources) sizes.set(path, files.get(inBundle(bundle, path))!.size)

      const executables = new Set<string>()
      for (const path of embedded.get(bundle) ?? []) {
        const directory = path.slice(0, path.length - "/Info.plist".length)
        const inner = str(readPlistFile(`${bundlePath}/${path}`), "CFBundleExecutable")
        if (inner !== undefined) executables.add(`${directory}/${inner}`)
      }

      const reusable = new Map<string, FileDigests>()
      const envelopeEntry = files.get(inBundle(bundle, ENVELOPE_PATH))
      if (envelopeEntry !== undefined) {
        const sealed = sealedDigests(readPlistFile(`${bundlePath}/${ENVELOPE_PATH}`))
        for (const path of resources) {
          if (path === "Info.plist" || libraries.includes(path) || executables.has(path)) continue
          const digests = sealed(path)
          if (digests === null) continue
          if (files.get(inBundle(bundle, path))!.modified > envelopeEntry.modified) continue
          reusable.set(path, digests)
        }
      }

      const needed = [executableName, ...resources.filter(path =>
        path !== "Info.plist" && !reusable.has(path) && !(embedded.get(bundle) ?? []).includes(path))]
      for (const path of needed) {
        const entry = files.get(inBundle(bundle, path))
        if (entry === undefined) continue
        second.push(inBundle(bundle, path))
        stats.extractedFiles++
        stats.extractedBytes += entry.size
      }
      for (const path of reusable.keys()) {
        stats.reusedFiles++
        stats.reusedBytes += sizes.get(path) ?? 0
      }
      bundles.set(bundlePath, {
        layout: { executableName, resources, nested: found.nested, libraries, sizes },
        reusable,
      })
    }
    await extractZipEntries(ipaPath, second.map(path => `${appRoot}/${path}`), workDir)

    const extracted = [...first, ...second].sort(comparePaths)
    for (const path of first) {
      if (!path.endsWith(ENVELOPE_PATH)) {
        stats.extractedFiles++
        stats.extractedBytes += files.get(path)?.size ?? 0
      }
    }
    return new ArchiveSource(workDir, appPath, bundleName, extracted, entries, stats, bundles)
  }

  inspect(bundlePath: string): InspectedBundle {
    const bundle = this.bundles.get(bundlePath)
    if (bundle === undefined) throw new BundleError(`${bundlePath} is not a bundle in this archive`)
    return bundle.layout
  }

  digest(bundlePath: string, relative: string, rewritten: boolean): Promise<FileDigests> {
    const bundle = this.bundles.get(bundlePath)
    if (!rewritten) {
      const known = bundle?.reusable.get(relative)
      if (known !== undefined) return Promise.resolve(known)
    }
    return digestFile(`${bundlePath}/${relative}`, rewritten ? undefined : bundle?.layout.sizes.get(relative))
  }
}
