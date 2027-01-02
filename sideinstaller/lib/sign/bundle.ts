// Signing a whole bundle: rewrite the identifier, drop in the profile, seal the resources, sign the
// executable, and do the nested bundles first so the outer envelope covers their final bytes.
//
// The order is forced by what seals what:
//
//   1. nested bundles, because their files change and the outer envelope lists them;
//   2. `Info.plist`, because slot 1 hashes it;
//   3. `embedded.mobileprovision`;
//   4. `_CodeSignature/CodeResources`, which hashes everything above and is itself hashed into
//      slot 3;
//   5. the executable last, because signing it writes the CodeDirectory that references all of it.
import { Bytes } from "../util"
import {
  asDict, digestBytes, digestFile, digestFileInPieces, equal, fileSize, parsePlist, RandomAccessFile, str, temporaryRoot, writeFileParts,
  writeFileRanges, writeXml, type FileDigests, type FileRange, type PlistDict,
} from "../util"
import { codeSignatureOffset, planSignatureRegion, type SignaturePlan } from "./attach"
import { FileImage, MemoryImage, type ThinImage } from "./image"
import { MH_FILE_TYPE, buildFatBinary, fatBinary, layoutFatBinary, CPU_TYPE_ARM64, type FatSlice } from "./macho"
import { buildCodeResources, type ResourceEntry } from "./coderesources"
import { buildCmsSignature } from "./cms"
import { emptyRequirements } from "./requirements"
import type { RsaPrivateKey } from "./rsa"
import {
  buildSignatureBlobs, execSegFlagsFor, plannedSignatureLength, nextCmsReservation,
  DEFAULT_CMS_BLOB_RESERVATION, type CodeSlots,
} from "./writer"
import {
  entitlementsFor, nestedBundleIdentifier, type ProvisioningProfile,
} from "./provisioning"

/**
 * The directories whose children are nested code bundles.
 *
 * App extensions live under `PlugIns/`, ExtensionKit extensions under `Extensions/`, frameworks
 * under `Frameworks/`, Watch companion apps under `Watch/` and App Clips under `AppClips/`. A
 * candidate is only a nested bundle when its `Info.plist` names an executable that exists. A `.bundle`
 * full of resources is not one, whatever it is named: Apple seals its files with the host's envelope,
 * and there is nothing inside it to sign anyway.
 */
export const CODE_BUNDLE_PARENTS = ["PlugIns", "Extensions", "Frameworks", "Watch", "AppClips"]

export class BundleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "BundleError"
  }
}

export const MACHO_SIZE_LIMIT = 0xffffffff
export const IN_MEMORY_LIMIT = 32 * 1024 * 1024
const FAT_HEADER_BYTES = 4096

export class MachOTooLargeError extends BundleError {
  constructor(readonly path: string, readonly bytes: number) {
    super(`${path} is ${bytes} bytes; a Mach-O over ${MACHO_SIZE_LIMIT} bytes cannot be signed`)
    this.name = "MachOTooLargeError"
  }
}

function fs(): any {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new BundleError("this build has no FileManager")
  return manager
}

/** Reads a file as bytes. The runtime's byte reader returns an ArrayBuffer despite its types. */
export function readBytes(path: string): Bytes {
  const raw = fs().readAsBytesSync(path)
  const bytes: Bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer)
  const size = fileSize(path)
  if (bytes.length < size) throw new BundleError(`${path} is ${size} bytes but only ${bytes.length} could be read`)
  return bytes
}

/** Writes bytes. Sync on purpose: an unawaited async write is dropped when the script ends. */
export function writeBytes(path: string, bytes: Bytes): void {
  fs().writeAsBytesSync(path, bytes)
}

export function readPlistFile(path: string): PlistDict {
  return asDict(parsePlist(readBytes(path)))
}

/**
 * Sets `CFBundleIdentifier`, leaving every other key as it was.
 *
 * The dictionary is copied rather than mutated: rewriting a parsed `Info.plist` should not have a
 * side effect on the value the caller still holds.
 */
export function rewriteBundleIdentifier(info: PlistDict, identifier: string): PlistDict {
  const current = str(info, "CFBundleIdentifier")
  if (current === undefined) {
    throw new BundleError("this Info.plist has no CFBundleIdentifier to rewrite")
  }
  return { ...info, CFBundleIdentifier: identifier }
}

function dictionaryOf(value: unknown): PlistDict | null {
  if (value === null || typeof value !== "object" || Array.isArray(value) || value instanceof Date) return null
  return value as PlistDict
}

export function rewriteNestedReferences(info: PlistDict, oldIdentifier: string, newIdentifier: string): PlistDict {
  if (oldIdentifier === newIdentifier) return info
  const replace = (value: string): string => value.split(oldIdentifier).join(newIdentifier)
  let out = info
  const writable = (): PlistDict => {
    if (out === info) out = { ...info }
    return out
  }
  const companion = info.WKCompanionAppBundleIdentifier
  if (typeof companion === "string") {
    const next = replace(companion)
    if (next !== companion) writable().WKCompanionAppBundleIdentifier = next
  }
  const extensionInfo = dictionaryOf(info.NSExtension)
  if (extensionInfo === null) return out
  const attributes = dictionaryOf(extensionInfo.NSExtensionAttributes)
  const companionApp = attributes === null ? undefined : attributes.WKAppBundleIdentifier
  let nextExtension: PlistDict | null = null
  if (typeof companionApp === "string") {
    const next = replace(companionApp)
    if (next !== companionApp) {
      nextExtension = { ...extensionInfo, NSExtensionAttributes: { ...attributes!, WKAppBundleIdentifier: next } }
    }
  }
  const documentGroup = extensionInfo.NSExtensionFileProviderDocumentGroup
  if (typeof documentGroup === "string") {
    const next = replace(documentGroup)
    if (next !== documentGroup) {
      nextExtension = { ...(nextExtension ?? extensionInfo), NSExtensionFileProviderDocumentGroup: next }
    }
  }
  if (nextExtension !== null) writable().NSExtension = nextExtension
  return out
}

/**
 * Whether a directory is a nested code bundle this signer descends into.
 *
 * `parent` names the directory holding it — only a direct child of one of `CODE_BUNDLE_PARENTS`
 * qualifies — and it has to carry an `Info.plist` to be a bundle at all. Anything else is walked like an ordinary directory, so its files
 * end up sealed by the host's envelope.
 */
function isCodeBundle(parent: string, path: string): boolean {
  if (!CODE_BUNDLE_PARENTS.includes(parent)) return false
  const plistPath = `${path}/Info.plist`
  if (!fs().existsSync(plistPath)) return false
  let executable: string | undefined
  try {
    executable = str(readPlistFile(plistPath), "CFBundleExecutable")
  } catch {
    return false
  }
  return executable !== undefined && fs().existsSync(`${path}/${executable}`)
}

export interface BundleLayout {
  /** The executable, named by `CFBundleExecutable`. */
  executableName: string
  /** Resource files, relative paths, excluding the executable, `_CodeSignature`, and nested bundles. */
  resources: string[]
  /** Nested bundle directories, relative paths. Signed first, and NOT listed in the envelope. */
  nested: string[]
  /** `.dylib` files anywhere in the bundle, relative paths: signed on their own, and sealed too. */
  libraries: string[]
}

/**
 * Gathers a bundle's resource files and nested bundle directories.
 *
 * Separate from `inspectBundle` because the signer needs the list without the executable's name
 * lookup. An envelope must seal the bytes as they are after the new `Info.plist` and the profile are
 * written, and must list the profile: a device reports either mistake as "a sealed resource is
 * missing or invalid".
 *
 * Nested bundle directories are returned separately and are NOT walked here: the caller signs them
 * first and seals each of their files, re-rooted under this bundle, into this bundle's envelope, so
 * listing their files here as well would seal every one of them twice.
 *
 * Only the children of `CODE_BUNDLE_PARENTS` count as nested — anything else is walked like an
 * ordinary directory, so its files are sealed by the host's envelope.
 */
export interface BundleResources {
  resources: string[]
  nested: string[]
  libraries: string[]
  /** Sizes of the resources the listing could stat directly, by relative path. */
  sizes: Map<string, number>
}

export function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function parentNameOf(entry: string, slash: number): string {
  return slash === -1 ? "" : entry.slice(entry.lastIndexOf("/", slash - 1) + 1, slash)
}

export function collectResources(bundlePath: string, executableName: string): BundleResources {
  const manager = fs()
  const resources: string[] = []
  const nested: string[] = []
  const libraries: string[] = []
  const sizes = new Map<string, number>()

  const addFile = (relative: string, name: string, size: number | null) => {
    if (relative === executableName) return // sealed by the CodeDirectory, not here
    // A `.dylib` is signed in its own right AND sealed as a resource — the reference signer's
    // `should_hash_resource` only exempts files *inside* a nested bundle, not the dylib itself.
    if (name.endsWith(".dylib")) libraries.push(relative)
    resources.push(relative)
    if (size !== null) sizes.set(relative, size)
  }

  const walk = (relative: string, parent: string) => {
    const absolute = relative === "" ? bundlePath : `${bundlePath}/${relative}`
    const names = (manager.readDirectorySync(absolute) as string[]).slice().sort()
    for (const name of names) {
      if (name === "." || name === "..") continue
      if (name === "_CodeSignature" || name === "CodeResources") continue
      const childRelative = relative === "" ? name : `${relative}/${name}`
      if (manager.isDirectorySync(`${bundlePath}/${childRelative}`)) {
        if (isCodeBundle(parent, `${bundlePath}/${childRelative}`)) {
          nested.push(childRelative)
        } else {
          walk(childRelative, name)
        }
        continue
      }
      addFile(childRelative, name, null)
    }
  }

  const entries = (manager.readDirectorySync(bundlePath, true) as string[])
    .filter(entry => entry.split("/").every(part => part !== "" && part !== "." && part !== ".."))
    .sort(comparePaths)
  const parents = new Set<string>()
  for (const entry of entries) {
    for (let at = entry.indexOf("/"); at !== -1; at = entry.indexOf("/", at + 1)) parents.add(entry.slice(0, at))
  }
  const excluded = new Set<string>()
  const insideExcluded = (entry: string) => {
    for (let at = entry.indexOf("/"); at !== -1; at = entry.indexOf("/", at + 1)) {
      if (excluded.has(entry.slice(0, at))) return true
    }
    return false
  }

  for (const entry of entries) {
    if (insideExcluded(entry)) continue
    const slash = entry.lastIndexOf("/")
    const name = entry.slice(slash + 1)
    const parent = parentNameOf(entry, slash)
    const absolute = `${bundlePath}/${entry}`
    if (name === "_CodeSignature" || name === "CodeResources") {
      excluded.add(entry)
      continue
    }
    if (parents.has(entry)) {
      if (isCodeBundle(parent, absolute)) {
        nested.push(entry)
        excluded.add(entry)
      }
      continue
    }
    const stat = manager.statSync(absolute)
    if (stat.type === "NSFileTypeDirectory" || stat.type === "directory") {
      if (isCodeBundle(parent, absolute)) nested.push(entry)
      continue
    }
    if (stat.type === "NSFileTypeSymbolicLink" || stat.type === "link") {
      if (!manager.isDirectorySync(absolute)) addFile(entry, name, null)
      else if (isCodeBundle(parent, absolute)) nested.push(entry)
      else walk(entry, name)
      continue
    }
    addFile(entry, name, Number(stat.size ?? 0))
  }

  resources.sort(comparePaths)
  nested.sort()
  libraries.sort()
  return { resources, nested, libraries, sizes }
}

/** What a bundle contains right now: the executable name plus everything `collectResources` finds. */
export function inspectBundle(bundlePath: string, source?: BundleSource): BundleLayout {
  const seen = (source ?? new DirectorySource()).inspect(bundlePath)
  return {
    executableName: seen.executableName, resources: seen.resources, nested: seen.nested, libraries: seen.libraries,
  }
}

/** A bundle's contents plus the sizes the listing could stat, which is what the signer needs. */
export interface InspectedBundle extends BundleResources {
  executableName: string
}

export interface BundleSource {
  inspect(bundlePath: string): InspectedBundle
  digest(bundlePath: string, relative: string, rewritten: boolean): Promise<FileDigests>
}

/**
 * A bundle unpacked on disk: listed by walking it, every resource hashed from its file.
 *
 * An install asks for the same listings three times — which bundles there are, which files signing
 * leaves alone, and then signing itself — and a listing is a recursive walk with a `stat` per entry,
 * which for a framework is hundreds of calls. The cache belongs to a single install (the engine makes
 * one and hands it along), so a bundle that changes under it is still read again on the next run.
 */
export class DirectorySource implements BundleSource {
  private readonly seen = new Map<string, InspectedBundle>()

  digest(bundlePath: string, relative: string, rewritten: boolean): Promise<FileDigests> {
    const size = rewritten ? undefined : this.inspect(bundlePath).sizes.get(relative)
    return digestFile(`${bundlePath}/${relative}`, size)
  }

  inspect(bundlePath: string): InspectedBundle {
    const held = this.seen.get(bundlePath)
    if (held !== undefined) return held
    const info = readPlistFile(`${bundlePath}/Info.plist`)
    const executableName = str(info, "CFBundleExecutable")
    if (executableName === undefined) {
      throw new BundleError(`${bundlePath}/Info.plist has no CFBundleExecutable`)
    }
    const made: InspectedBundle = { executableName, ...collectResources(bundlePath, executableName) }
    this.seen.set(bundlePath, made)
    return made
  }
}

export function untouchedBySigning(bundlePath: string, source?: BundleSource): (relative: string) => boolean {
  const bundles = source ?? new DirectorySource()
  const roots = new Map<string, string>()
  const visit = (relative: string) => {
    const absolute = relative === "" ? bundlePath : `${bundlePath}/${relative}`
    const layout = bundles.inspect(absolute)
    roots.set(relative, layout.executableName)
    for (const nested of layout.nested) visit(relative === "" ? nested : `${relative}/${nested}`)
  }
  visit("")
  const deepest = [...roots.keys()].sort((a, b) => b.length - a.length)

  return relative => {
    if (relative.endsWith(".dylib")) return false
    const root = deepest.find(candidate => candidate === "" || relative.startsWith(`${candidate}/`)) ?? ""
    const inner = root === "" ? relative : relative.slice(root.length + 1)
    return inner !== "Info.plist"
      && inner !== "embedded.mobileprovision"
      && inner !== roots.get(root)
      && inner !== "CodeResources"
      && !inner.startsWith("_CodeSignature/")
  }
}

async function digestResources(
  source: BundleSource,
  bundlePath: string,
  paths: string[],
  rewritten: Set<string>,
): Promise<ResourceEntry[]> {
  const entries: ResourceEntry[] = []
  for (const path of paths) {
    entries.push({ path, digests: await source.digest(bundlePath, path, rewritten.has(path)) })
  }
  return entries
}

export interface SignBundleOptions {
  /** Profile to sign this bundle with. */
  profile: ProvisioningProfile
  /** The signer's certificate, DER. */
  certificate: Bytes
  /** Certificates the signer's chain can be built from, DER, in any order. */
  chain?: Bytes[]
  privateKey: RsaPrivateKey
  /** The identifier to give this bundle. */
  identifier: string
  /** Fixed in tests so the output is reproducible. */
  signingTime?: Date
  /**
   * The App Groups this bundle's AltStore-family readers should use, written as `ALTAppGroups` into
   * the app's and each extension's `Info.plist`.
   *
   * A re-signed app is registered under a new group (`group.<id>.<team>`), while the group its code
   * asks for is the one it was built with, so the two only meet through this key. Frameworks and
   * dylibs are not given it.
   */
  altAppGroups?: string[]
  /** Called after each bundle is signed, for progress. */
  onBundle?: (path: string, identifier: string) => void | Promise<void>
  /** Listings and digests for this run; the engine hands over the one it built while describing the app. */
  source?: BundleSource
}

export interface SignedBundle {
  path: string
  identifier: string
  /** The identifier this bundle had before, so nested ones can be re-derived. */
  originalIdentifier: string
  cdhash: string
  nested: SignedBundle[]
  /** The identifiers the `.dylib` files in this bundle were signed under. */
  libraries: string[]
}

/**
 * Signs a bundle in place, nested bundles first.
 *
 * What each kind of bundle is given is the reference implementation's rule (`isideload`'s `sign.rs`
 * over `apple-codesign-quick`'s `bundle.rs`) rather than a per-case guess:
 *
 *   * the application — the identifier it was given, the profile, and the entitlements cut for it;
 *   * an app extension — the identifier derived from its host's, a copy of the host's profile (a host
 *     reads an extension's copy back), and the profile's entitlements **cut for that extension's own
 *     identifier**;
 *   * a framework — neither a profile nor anything but an empty entitlements dictionary;
 *   * a `.dylib` — signed on its own, under its own file name;
 *   * and every nested bundle's files, executable and envelope are sealed into its host's envelope.
 */
export async function signBundle(bundlePath: string, options: SignBundleOptions): Promise<SignedBundle> {
  return (await signOne(bundlePath, options, null)).signed
}

/** A signed bundle, plus what it contributes to the envelope of the bundle holding it. */
interface SignedBundleResult {
  signed: SignedBundle
  contributions: ResourceEntry[]
}

/** `_CodeSignature`, where a bundle's envelope lives. */
const CODE_SIGNATURE_DIR = "_CodeSignature"

/** What a nested bundle takes from the bundle it sits in. */
interface HostContext {
  /** The identifier the host had before this run; a plugin's identifier is derived from it. */
  identifierBefore: string
  /** The identifier the host gets in this run; nested identifiers derive from it. */
  hostIdentifier: string
  /** The application's original identifier, for cross-references inside nested bundles. */
  rootIdentifierBefore: string
  /** The host's profile, copied into each extension. */
  profile: Bytes
}

async function signOne(
  bundlePath: string,
  options: SignBundleOptions,
  host: HostContext | null,
): Promise<SignedBundleResult> {
  // The executable name and the nested bundles come from the Info.plist as it is now; the
  // resources are hashed AFTER the writes below, because the envelope has to seal the bytes that
  // will actually be in the bundle. The writes add at most the profile to the list.
  const infoBefore = readPlistFile(`${bundlePath}/Info.plist`)
  const executableName = str(infoBefore, "CFBundleExecutable")
  if (executableName === undefined) {
    throw new BundleError(`${bundlePath}/Info.plist has no CFBundleExecutable`)
  }
  const wasIdentifier = str(infoBefore, "CFBundleIdentifier")
  if (wasIdentifier === undefined) {
    throw new BundleError(`${bundlePath}/Info.plist has no CFBundleIdentifier`)
  }
  const source = options.source ?? new DirectorySource()
  const layoutBefore = source.inspect(bundlePath)
  const nestedBefore = layoutBefore.nested

  // An extension's identifier follows its host's; a framework keeps its own.
  const isExtension = bundlePath.endsWith(".appex")
  const isNestedApp = host !== null && bundlePath.endsWith(".app")
  const derivesIdentifier = isExtension || isNestedApp
  const identifier = host === null
    ? options.identifier
    : derivesIdentifier
      ? nestedBundleIdentifier(host.hostIdentifier, host.identifierBefore, wasIdentifier)
      : wasIdentifier

  // What this bundle is signed with: the profile's entitlements, cut for the identifier the *profile*
  // covers.
  //
  // That is the application's identifier for an extension too — an extension does not claim its own.
  // Apple's own signed appex does claim its own, but its profile is a *team* profile whose
  // `application-identifier` is a wildcard, so any App ID the
  // team owns is covered. The profile the portal hands out here is scoped to one App ID
  // (`6HGT5G4D3S.com.SideStore.…`), and an extension claiming something else is refused with
  // `0xe8008015` — "a valid provisioning profile for this executable was not found". The reference
  // signer does the same, and says so in its comment. Covering each extension individually would mean
  // registering an App ID and downloading a profile per extension.
  //
  // A framework gets an empty dictionary rather than nothing, because the reference signer always
  // writes slot 5.
  const signedEntitlements: PlistDict =
    host === null || isExtension || isNestedApp
      ? entitlementsFor(options.profile, host === null ? identifier : options.identifier)
      : {}
  const profile = host === null ? options.profile.raw : host.profile
  const carriesProfile = host === null || isExtension || isNestedApp

  // 1. nested bundles first, so the outer envelope sees their final bytes. Each is told what its
  // host was before this run, which is what it derives its own identifier from.
  const rootIdentifierBefore = host === null ? wasIdentifier : host.rootIdentifierBefore
  const childResults: SignedBundleResult[] = []
  for (const relative of nestedBefore) {
    childResults.push(await signOne(`${bundlePath}/${relative}`, { ...options, source }, {
      identifierBefore: wasIdentifier, hostIdentifier: identifier, rootIdentifierBefore, profile,
    }))
  }
  const nested: SignedBundle[] = childResults.map(result => result.signed)

  // 2. the `.dylib` files, which are signed in their own right.
  const libraries: string[] = []
  for (const relative of layoutBefore.libraries) {
    libraries.push(await signLibrary(`${bundlePath}/${relative}`, relative, options))
  }

  // 3. Info.plist, because slot 1 hashes it. Written when the identifier moves, and whenever a key
  // has to go in — a framework's file keeps the bytes it shipped with either way.
  const infoAfter = host === null
    ? withAltAppGroups(infoBefore, options, host, isExtension)
    : rewriteNestedReferences(withAltAppGroups(infoBefore, options, host, isExtension), rootIdentifierBefore, options.identifier)
  if (identifier !== wasIdentifier || infoAfter !== infoBefore) {
    writeBytes(`${bundlePath}/Info.plist`, new TextEncoder().encode(writeXml(
      identifier === wasIdentifier ? infoAfter : rewriteBundleIdentifier(infoAfter, identifier))))
  }

  // 4. the profile, which only the application and its extensions carry.
  if (carriesProfile) writeBytes(`${bundlePath}/embedded.mobileprovision`, profile)

  // 5. the resource envelope, gathered now that the bundle is in its final shape. Whatever an
  // earlier signer left in `_CodeSignature` goes first: a stray `ResourceRules.plist` would survive
  // unsealed, and a device reads that as a sealed resource gone missing.
  const infoBytes = readBytes(`${bundlePath}/Info.plist`)
  const resourcePaths = carriesProfile && !layoutBefore.resources.includes("embedded.mobileprovision")
    ? [...layoutBefore.resources, "embedded.mobileprovision"].sort(comparePaths)
    : layoutBefore.resources
  const rewritten = new Set(["Info.plist", "embedded.mobileprovision", ...layoutBefore.libraries])
  const resources = await digestResources(source, bundlePath, resourcePaths, rewritten)
  // A nested bundle's files are sealed one by one, re-rooted under this bundle, and so are its
  // executable and its own envelope. The reference signer's `merge_sub_bundle_resources` does
  // exactly this; leaving them out was this project's own guess, and it was wrong.
  const sealed: ResourceEntry[] = [...resources]
  childResults.forEach((result, index) => {
    for (const entry of result.contributions) {
      sealed.push({ path: `${nestedBefore[index]}/${entry.path}`, digests: entry.digests })
    }
  })
  const envelope = buildCodeResources(sealed)
  const envelopeBytes = new TextEncoder().encode(writeXml(envelope.envelope))
  const codeSignatureDir = `${bundlePath}/${CODE_SIGNATURE_DIR}`
  if (fs().existsSync(codeSignatureDir)) fs().removeSync(codeSignatureDir)
  fs().createDirectorySync(codeSignatureDir, true)
  writeBytes(`${codeSignatureDir}/CodeResources`, envelopeBytes)

  // 6. the executable, last.
  const executablePath = `${bundlePath}/${executableName}`
  const signed = await signExecutable(executablePath, {
    entitlements: signedEntitlements,
    infoPlist: infoBytes,
    codeResources: envelopeBytes,
    certificate: options.certificate,
    chain: options.chain,
    teamId: options.profile.teamIdentifier,
    privateKey: options.privateKey,
    identifier,
    ...(options.signingTime !== undefined ? { signingTime: options.signingTime } : {}),
  })

  await options.onBundle?.(bundlePath, identifier)

  // What this bundle gives the envelope of the bundle it sits in.
  const contributions: ResourceEntry[] = [
    ...sealed,
    { path: executableName, digests: signed.digests },
    { path: `${CODE_SIGNATURE_DIR}/CodeResources`, digests: digestBytes(envelopeBytes) },
  ]

  return {
    signed: {
      path: bundlePath,
      identifier,
      originalIdentifier: wasIdentifier,
      cdhash: signed.cdhash,
      nested,
      libraries,
    },
    contributions,
  }
}

/**
 * The `Info.plist` to seal, with `ALTAppGroups` in it when the app asks for one.
 *
 * The application and its extensions both read the key, each from its own `Info.plist`; a framework
 * gets nothing. The reference implementation writes it for the apps that carry this convention
 * (`AltStore`, `SideStore`, and a LiveContainer build holding SideStore).
 */
function withAltAppGroups(
  info: PlistDict,
  options: SignBundleOptions,
  host: HostContext | null,
  isExtension: boolean,
): PlistDict {
  const groups = options.altAppGroups
  if (groups === undefined || groups.length === 0) return info
  if (host !== null && !isExtension) return info
  return { ...info, ALTAppGroups: [...groups] }
}

/**
 * Signs one `.dylib` in place, the way the reference signer does: the file's own name is its
 * identifier (`TweakLoader.dylib`, extension and all), it carries an empty entitlements dictionary,
 * and it has neither an `Info.plist` nor a resource envelope of its own — it is a file, not a bundle.
 */
async function signLibrary(path: string, relative: string, options: SignBundleOptions): Promise<string> {
  const identifier = relative.slice(relative.lastIndexOf("/") + 1)
  await signExecutable(path, {
    entitlements: {},
    infoPlist: null,
    codeResources: null,
    certificate: options.certificate,
    chain: options.chain,
    teamId: options.profile.teamIdentifier,
    privateKey: options.privateKey,
    identifier,
    ...(options.signingTime !== undefined ? { signingTime: options.signingTime } : {}),
  })
  return identifier
}

export interface SignExecutableOptions {
  /**
   * What the binary is allowed to do: the profile's entitlements, or an empty dictionary. Null for a
   * library loaded from outside a bundle, which the device refuses when it carries any.
   */
  entitlements: PlistDict | null
  /** `Info.plist`, for slot 1. Null for a file that is not a bundle, such as a dylib. */
  infoPlist: Bytes | null
  /** `_CodeSignature/CodeResources`, for slot 3. Null for a file that is not a bundle. */
  codeResources: Bytes | null
  certificate: Bytes
  /** Certificates the signer's chain can be built from, DER, in any order. */
  chain?: Bytes[]
  /** The signing team, which goes into the CodeDirectory. Null or absent leaves it out. */
  teamId?: string | null
  privateKey: RsaPrivateKey
  identifier: string
  signingTime?: Date
  inMemoryLimit?: number
}

export interface SignedExecutable {
  cdhash: string
  digests: FileDigests
}

/**
 * `execSegFlags` by what the file IS, which is what a real signer writes: an executable that may run
 * unsigned code is 0x11, a library is 0. The reference signer composes the same bits from the
 * entitlements.
 */
function execSegFlagsForFile(entitlements: PlistDict, fileType: number): bigint {
  return execSegFlagsFor(entitlements, (MH_FILE_TYPE as Record<number, string>)[fileType] === "executable")
}

/**
 * Signs one Mach-O in place: requirements, entitlements, the resource envelope, a CMS over the
 * primary CodeDirectory, and the signature appended to the file.
 *
 * The blobs are built twice on purpose. The CMS signs the primary CodeDirectory, and the
 * CodeDirectory does not depend on the CMS — a CMS is a sibling blob in the superblob — so the
 * first build produces the CodeDirectory, the CMS is made over it, and the second build emits the
 * superblob with the CMS in place. Both builds must be given identical inputs, so they are made
 * from one options object here.
 */
export async function signExecutable(path: string, options: SignExecutableOptions): Promise<SignedExecutable> {
  const size = fileSize(path)
  if (size > MACHO_SIZE_LIMIT) throw new MachOTooLargeError(path, size)
  if (size > (options.inMemoryLimit ?? IN_MEMORY_LIMIT)) return signLargeExecutable(path, size, options)
  const file = readBytes(path)
  const slices = fatBinary(file)
  if (slices === null) {
    const signed = await signBytes(file, options)
    writeBytes(path, signed.file)
    return { cdhash: signed.cdhash, digests: digestBytes(signed.file) }
  }

  // A universal binary is signed one slice at a time, because each slice is a Mach-O in its own
  // right: its load-command offsets count from its own first byte, so nothing of the container
  // reaches the hashes. The container is then rebuilt around the slices that came back, since a
  // signature that had to grow moves every slice after it.
  const signed: { file: Bytes, cdhash: string }[] = []
  for (const slice of slices) {
    signed.push(await signBytes(file.subarray(slice.offset, slice.offset + slice.size), options))
  }
  const cdhash = arm64Hash(slices, signed)
  const rebuilt = buildFatBinary(slices.map(({ cpuType, cpuSubtype, align }, index) =>
    ({ cpuType, cpuSubtype, align, bytes: signed[index].file })))
  writeBytes(path, rebuilt)
  return { cdhash, digests: digestBytes(rebuilt) }
}

function arm64Hash(slices: FatSlice[], signed: { cdhash: string }[]): string {
  const index = slices.findIndex(slice => slice.cpuType === CPU_TYPE_ARM64)
  if (index === -1) {
    throw new BundleError(
      "a universal binary with no arm64 slice cannot be signed (cpu types " +
      slices.map(slice => `0x${slice.cpuType.toString(16)}`).join(", ") + ")",
    )
  }
  return signed[index].cdhash
}

async function signLargeExecutable(path: string, size: number, options: SignExecutableOptions): Promise<SignedExecutable> {
  const file = new RandomAccessFile(path)
  let slices: FatSlice[] | null
  try {
    slices = fatBinary(file.read(0, Math.min(FAT_HEADER_BYTES, size)), size)
  } finally {
    file.close()
  }
  if (slices === null) return signFile(path, options)
  const cdhash = await signFatFile(path, slices, options)
  return { cdhash, digests: await digestFileInPieces(path) }
}

async function signFatFile(path: string, slices: FatSlice[], options: SignExecutableOptions): Promise<string> {
  const folder = `${temporaryRoot()}/slices`
  if (fs().existsSync(folder)) fs().removeSync(folder)
  fs().createDirectorySync(folder, true)
  try {
    const signed: { path: string, size: number, cdhash: string }[] = []
    for (const [index, slice] of slices.entries()) {
      const slicePath = `${folder}/${index}`
      writeFileRanges([{ path, offset: slice.offset, length: slice.size }], slicePath)
      const { cdhash } = await signFile(slicePath, options)
      signed.push({ path: slicePath, size: fileSize(slicePath), cdhash })
    }
    const cdhash = arm64Hash(slices, signed)
    const layout = layoutFatBinary(slices.map(({ cpuType, cpuSubtype, align }, index) =>
      ({ cpuType, cpuSubtype, align, size: signed[index].size })))
    const parts: (Bytes | FileRange)[] = [layout.header]
    let at = layout.header.length
    signed.forEach((slice, index) => {
      parts.push(new Uint8Array(layout.offsets[index] - at), { path: slice.path, offset: 0, length: slice.size })
      at = layout.offsets[index] + slice.size
    })
    fs().removeSync(path)
    writeFileParts(parts, path)
    return cdhash
  } finally {
    fs().removeSync(folder)
  }
}

async function signFile(path: string, options: SignExecutableOptions): Promise<SignedExecutable> {
  const image = new FileImage(path)
  const { plan, signature, cdhash } = await signImage(image, options)
  return { cdhash, digests: await image.write(plan, signature) }
}

async function signBytes(file: Bytes, options: SignExecutableOptions): Promise<{ file: Bytes, cdhash: string }> {
  const image = new MemoryImage(file)
  const { signature, cdhash } = await signImage(image, options)
  return { file: image.signed(signature), cdhash }
}

/**
 * Makes the signature for one thin Mach-O, and the plan for where it goes.
 *
 * The region is reserved before anything is hashed, the order the reference signer uses: reserving
 * writes into the Mach-O header, the header is inside the first page, and the page hashes cover that
 * page — so hashing first would leave page 0 describing bytes that no longer exist. The region's
 * length is planned from the blob sizes plus a reservation for the CMS, which cannot be built until
 * the CodeDirectories exist; the CMS is therefore built from a provisional pair, and a reservation
 * that turns out too small is doubled and the whole region re-planned.
 */
async function signImage(
  image: ThinImage, options: SignExecutableOptions,
): Promise<{ plan: SignaturePlan, signature: Bytes, cdhash: string }> {
  const macho = image.macho

  const text = macho.segments.find(segment => segment.name === "__TEXT")
  if (text === undefined) throw new BundleError("this Mach-O has no __TEXT segment")

  const isExecutable = (MH_FILE_TYPE as Record<number, string>)[macho.header.fileType] === "executable"

  // The reference signer writes an empty requirements superblob; see `emptyRequirements`.
  const requirement = emptyRequirements()

  const blobsFor = (cms: Bytes | null, codeLimit: number, slots: CodeSlots) => buildSignatureBlobs({
    identifier: options.identifier,
    entitlements: options.entitlements,
    derEntitlements: isExecutable,
    requirements: requirement,
    codeLimit,
    executableSegment: {
      base: text.fileOffset,
      // The reference signer records the END of `__TEXT` (`fileoff + filesize`), which is the same
      // number as `filesize` alone only while the segment starts at offset zero.
      limit: text.fileOffset + text.fileSize,
      flags: execSegFlagsForFile(options.entitlements ?? {}, macho.header.fileType),
    },
    cms,
    flags: 0,
    ...(options.teamId != null ? { teamId: options.teamId } : {}),
    codeSlots: slots,
    infoPlist: options.infoPlist,
    codeResources: options.codeResources,
  })

  //
  // The region starts where the current signature does, or at the end of the file when there is none.
  let planCodeLimit = codeSignatureOffset(macho).offset
  let reservation = DEFAULT_CMS_BLOB_RESERVATION
  for (let attempt = 0; attempt < 8; attempt++) {
    const planned = plannedSignatureLength({
      identifier: options.identifier,
      teamId: options.teamId ?? null,
      codeLimit: planCodeLimit,
      isExecutable,
      entitlements: options.entitlements,
      requirementsLength: requirement.length,
      hasCms: true,
      cmsReservation: reservation,
    })

    const plan = planSignatureRegion(macho, planned)
    planCodeLimit = plan.codeLimit

    const slots = await image.codeSlots(plan)
    const provisional = blobsFor(null, plan.codeLimit, slots)
    const cms = buildCmsSignature({
      // Both CodeDirectories, so the Apple attributes can name a SHA-1 and a SHA-256 digest of the
      // same binary. Neither depends on the CMS, which is why the provisional build's two are the
      // final ones.
      codeDirectories: [
        { algorithm: "sha1", bytes: provisional.primaryCodeDirectory },
        { algorithm: "sha256", bytes: provisional.alternateCodeDirectory },
      ],
      certificate: options.certificate,
      ...(options.chain !== undefined ? { chain: options.chain } : {}),
      privateKey: options.privateKey,
      ...(options.signingTime !== undefined ? { signingTime: options.signingTime } : {}),
    })
    if (8 + cms.cms.length > reservation) {
      reservation = nextCmsReservation(reservation, 8 + cms.cms.length)
      continue
    }

    const blobs = blobsFor(cms.cms, plan.codeLimit, slots)
    if (!equal(blobs.primaryCodeDirectory, provisional.primaryCodeDirectory)
      || !equal(blobs.alternateCodeDirectory, provisional.alternateCodeDirectory)) {
      throw new BundleError("the CMS changed the CodeDirectory it signs, so the signature would not verify")
    }

    if (blobs.superblob.length > plan.size) {
      throw new BundleError(`the signature is ${blobs.superblob.length} bytes but the region is ${plan.size}`)
    }
    return { plan, signature: blobs.superblob, cdhash: blobs.cdhashSHA1 }
  }
  throw new BundleError("the CMS did not fit the reserved region after repeated growth")
}
