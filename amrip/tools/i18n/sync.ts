import { Script } from "scripting"
import { applyPatch, dropKeys, missingGroups, openPacks, PACK_DIR, packProblems, unusedKeys, type MissingGroup, type PackStore } from "./packs"

const USAGE: string = [
  `{"action":"missing"}`,
  `{"action":"apply","file":"/absolute/patch.json"}`,
  `{"action":"drop","keys":"media.play,media.pause"}`,
].join("\n")

function reportMissing(dir: string): string {
  const store: PackStore = openPacks(dir)
  const groups: MissingGroup[] = missingGroups(store)
  const unused: string[] = unusedKeys(store)
  const lines: string[] = [...store.problems]
  for (const [id, pack] of store.packs) lines.push(...packProblems(pack).map(problem => `${id} ${problem}`))
  for (const { keys, ids } of groups) {
    lines.push(`${keys.join(", ")}\n  ${ids.length}/${store.names.size}: ${ids.map(id => `${id}=${store.names.get(id)}`).join("; ")}`)
  }
  if (unused.length > 0) lines.push(`unused: ${unused.join(", ")}`)
  return lines.length === 0 ? `complete: ${store.packs.size} packs` : lines.join("\n")
}

function run(params: Record<string, string>): string {
  const dir: string = params.dir ?? PACK_DIR
  if (params.action === "missing") return reportMissing(dir)
  if (params.action === "apply" && typeof params.file === "string") {
    const result = applyPatch(JSON.parse(FileManager.readAsStringSync(params.file)), dir)
    return `applied ${result.texts} texts to ${result.languages} languages`
  }
  if (params.action === "drop" && typeof params.keys === "string") {
    const keys: string[] = params.keys.split(",").map(key => key.trim()).filter(key => key.length > 0)
    const result = dropKeys(keys, dir)
    return `dropped ${result.texts} texts from ${result.languages} languages`
  }
  return USAGE
}

void (async (): Promise<void> => {
  let output: string
  try {
    await Script.requestAccess(["fileSystem"])
    output = run(Script.queryParameters ?? {})
  } catch (error) {
    output = `FAILED ${error instanceof Error ? error.message : String(error)}`
  }
  Script.exit(output)
})()
