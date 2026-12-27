import { Path, Script } from "scripting"
import { zhHant } from "../../ui/i18n/zh-hant"

export type PackNode = Record<string, unknown>
export type Patch = Record<string, Record<string, unknown>>

export interface PackStore {
  names: Map<string, string>
  packs: Map<string, PackNode>
  problems: string[]
}

export interface MissingGroup {
  keys: string[]
  ids: string[]
}

export const PACK_DIR: string = Path.join(Script.directory, "assets", "i18n")

const CORE_IDS = new Set<string>(["zh-Hant", "zh-Hans", "en"])
const PLURAL_FORMS = new Set<string>(["=1", "zero", "one", "two", "few", "many", "other"])

const TEMPLATES: Record<string, Record<string, string[]>> = {
  "leave.downloading": { "leave.downloading": ["count"] },
  "login.refused": { "login.refused": [], "login.refusedCode": ["code"] },
  "collection.songs": { "collection.songs": ["count"] },
  "collection.download": { "collection.download": ["count"] },
  "collection.selected": { "collection.selected": ["count"] },
  "search.nothing": { "search.nothing": ["term"] },
  "downloads.confirmDelete": { "downloads.confirmDelete": ["title", "count"] },
  "downloads.confirmDeleteSelected": { "downloads.confirmDeleteSelected": ["count"] },
  "downloads.deleteFailed": { "downloads.deleteFailed": ["count"] },
  "downloads.missing": {
    "downloads.missing": ["items"],
    "downloads.missingSeparator": [],
    "downloads.missingKinds.cover": [],
    "downloads.missingKinds.lyrics": [],
    "downloads.missingKinds.tags": [],
  },
  "downloads.substitute": { "downloads.substitute": ["album"] },
  "settings.concurrent": { "settings.concurrent": ["count"] },
  "settings.wordByWord": { "settings.wordByWord": ["format"] },
  "settings.followAccount": { "settings.followAccount": [], "settings.followAccountRegion": ["region"] },
  "errors.other": { "errors.other": ["message"] },
}

function isNode(value: unknown): value is PackNode {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function leaves(node: PackNode, schema: ReadonlyMap<string, string[]>, prefix: string = ""): Array<[string, unknown]> {
  return Object.entries(node).flatMap(([key, value]: [string, unknown]): Array<[string, unknown]> => {
    const path: string = `${prefix}${key}`
    return isNode(value) && !schema.has(path) ? leaves(value, schema, `${path}.`) : [[path, value]]
  })
}

function buildSchema(): Map<string, string[]> {
  const schema = new Map<string, string[]>()
  for (const [path, value] of leaves(zhHant, new Map())) {
    if (typeof value !== "function") {
      schema.set(path, [])
      continue
    }
    const template: Record<string, string[]> | undefined = TEMPLATES[path]
    if (template === undefined) throw new Error(`${path}: declare its placeholders in TEMPLATES`)
    for (const [key, placeholders] of Object.entries(template)) schema.set(key, placeholders)
  }
  return schema
}

export const SCHEMA: ReadonlyMap<string, string[]> = buildSchema()

function placeholdersIn(text: string): string[] {
  return [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match: RegExpMatchArray): string => match[1])
}

function textProblem(value: unknown, allowed: string[], required: string[]): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return "expected non-empty text"
  const found: string[] = placeholdersIn(value)
  const unknown: string | undefined = found.find(name => !allowed.includes(name))
  if (unknown !== undefined) return `unknown placeholder {${unknown}}`
  const absent: string | undefined = required.find(name => !found.includes(name))
  return absent === undefined ? null : `missing placeholder {${absent}}`
}

function valueProblem(key: string, value: unknown): string | null {
  const placeholders: string[] | undefined = SCHEMA.get(key)
  if (placeholders === undefined) return "unknown key"
  if (!isNode(value)) return textProblem(value, placeholders, placeholders)
  if (!placeholders.includes("count")) return "plural forms not supported"
  if (!("other" in value)) return "plural forms need other"
  for (const [form, text] of Object.entries(value)) {
    if (!PLURAL_FORMS.has(form)) return `unknown plural form ${form}`
    const required: string[] = form === "other" ? placeholders : placeholders.filter(name => name !== "count")
    const problem: string | null = textProblem(text, placeholders, required)
    if (problem !== null) return `${form}: ${problem}`
  }
  return null
}

function hasKey(pack: PackNode, key: string): boolean {
  let cursor: unknown = pack
  for (const part of key.split(".")) {
    if (!isNode(cursor) || !Object.prototype.hasOwnProperty.call(cursor, part)) return false
    cursor = cursor[part]
  }
  return true
}

function parentOf(pack: PackNode, key: string): [PackNode, string] {
  const parts: string[] = key.split(".")
  const name: string = parts.pop() as string
  let cursor: PackNode = pack
  for (const part of parts) {
    if (!isNode(cursor[part])) cursor[part] = {}
    cursor = cursor[part] as PackNode
  }
  return [cursor, name]
}

export function packProblems(pack: PackNode): string[] {
  return leaves(pack, SCHEMA).flatMap(([key, value]: [string, unknown]): string[] => {
    if (!SCHEMA.has(key)) return []
    const problem: string | null = valueProblem(key, value)
    return problem === null ? [] : [`${key}: ${problem}`]
  })
}

export function openPacks(dir: string = PACK_DIR): PackStore {
  const manifest = JSON.parse(FileManager.readAsStringSync(Path.join(dir, "manifest.json"))) as Array<{ id: string; english: string }>
  const names = new Map<string, string>()
  const packs = new Map<string, PackNode>()
  const problems: string[] = []
  for (const { id, english } of manifest) {
    if (CORE_IDS.has(id)) continue
    names.set(id, english)
    try {
      const pack: unknown = JSON.parse(FileManager.readAsStringSync(Path.join(dir, `${id}.json`)))
      if (!isNode(pack)) throw new Error("expected an object")
      packs.set(id, pack)
    } catch (error) {
      problems.push(`${id}: missing or invalid pack json (${String(error)})`)
    }
  }
  return { names, packs, problems }
}

export function missingGroups(store: PackStore): MissingGroup[] {
  const groups = new Map<string, MissingGroup>()
  for (const key of SCHEMA.keys()) {
    const ids: string[] = [...store.packs].filter(([, pack]) => !hasKey(pack, key)).map(([id]) => id)
    if (ids.length === 0) continue
    const signature: string = ids.join()
    const group: MissingGroup = groups.get(signature) ?? { keys: [], ids }
    group.keys.push(key)
    groups.set(signature, group)
  }
  return [...groups.values()]
}

export function unusedKeys(store: PackStore): string[] {
  const keys = new Set<string>()
  for (const pack of store.packs.values()) {
    for (const [key] of leaves(pack, SCHEMA)) if (!SCHEMA.has(key)) keys.add(key)
  }
  return [...keys]
}

function serialize(pack: PackNode): string {
  const json: string = JSON.stringify(pack, null, 2)
  return `${json.replace(/[\u00a0\u202f]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`
}

function writePacks(dir: string, store: PackStore, ids: string[]): void {
  const originals = new Map<string, string>()
  try {
    for (const id of ids) {
      const path: string = Path.join(dir, `${id}.json`)
      originals.set(path, FileManager.readAsStringSync(path))
      FileManager.writeAsStringSync(path, serialize(store.packs.get(id) as PackNode))
    }
  } catch (error) {
    for (const [path, text] of originals) FileManager.writeAsStringSync(path, text)
    throw error
  }
}

function requireHealthy(store: PackStore): void {
  if (store.problems.length > 0) throw new Error(store.problems.slice(0, 12).join("\n"))
}

export function applyPatch(patch: unknown, dir: string = PACK_DIR): { languages: number; texts: number } {
  const store: PackStore = openPacks(dir)
  requireHealthy(store)
  if (!isNode(patch) || Object.keys(patch).length === 0) throw new Error("patch must map language ids to texts")
  const problems: string[] = []
  for (const [id, texts] of Object.entries(patch)) {
    if (CORE_IDS.has(id)) problems.push(`${id}: edit ui/i18n/${id.toLowerCase()}.ts`)
    else if (!store.packs.has(id)) problems.push(`${id}: unknown language`)
    else if (!isNode(texts) || Object.keys(texts).length === 0) problems.push(`${id}: expected key/text pairs`)
    else {
      for (const [key, value] of Object.entries(texts)) {
        const problem: string | null = valueProblem(key, value)
        if (problem !== null) problems.push(`${id} ${key}: ${problem}`)
      }
    }
  }
  if (problems.length > 0) throw new Error(`${problems.length} problems, nothing written\n${problems.slice(0, 20).join("\n")}`)
  let count: number = 0
  for (const [id, texts] of Object.entries(patch as Patch)) {
    for (const [key, value] of Object.entries(texts)) {
      const [parent, name] = parentOf(store.packs.get(id) as PackNode, key)
      parent[name] = value
      count += 1
    }
  }
  const ids: string[] = Object.keys(patch)
  writePacks(dir, store, ids)
  return { languages: ids.length, texts: count }
}

export function dropKeys(keys: string[], dir: string = PACK_DIR): { languages: number; texts: number } {
  const store: PackStore = openPacks(dir)
  requireHealthy(store)
  const known = new Set<string>([...SCHEMA.keys(), ...unusedKeys(store)])
  const unknown: string[] = keys.filter(key => !known.has(key))
  if (keys.length === 0 || unknown.length > 0) throw new Error(`unknown keys, nothing written: ${unknown.join(", ")}`)
  const changed: string[] = []
  let count: number = 0
  for (const [id, pack] of store.packs) {
    const present: string[] = keys.filter(key => hasKey(pack, key))
    if (present.length === 0) continue
    for (const key of present) {
      const [parent, name] = parentOf(pack, key)
      delete parent[name]
      count += 1
    }
    changed.push(id)
  }
  writePacks(dir, store, changed)
  return { languages: changed.length, texts: count }
}
