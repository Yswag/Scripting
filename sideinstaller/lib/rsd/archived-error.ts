import { parsePlist, PlistUid, type Bytes, type PlistDict, type PlistValue } from "../util"

const DEEPEST = 6
const REASONS = ["NSLocalizedDescription", "NSLocalizedFailureReason", "NSDebugDescription", "FunctionName", "LegacyErrorString"]

function dictionary(value: PlistValue | undefined): PlistDict | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null
  if (value instanceof Uint8Array || value instanceof Date || value instanceof PlistUid) return null
  return value as PlistDict
}

export function describeArchivedError(archive: Bytes): string | null {
  let root: PlistDict | null
  try {
    root = dictionary(parsePlist(archive))
  } catch {
    return null
  }
  const objects = root?.$objects
  if (!Array.isArray(objects)) return null
  const follow = (value: PlistValue | undefined): PlistValue | undefined => value instanceof PlistUid ? objects[value.value] : value

  const describe = (value: PlistValue | undefined, depth: number): string | null => {
    const error = dictionary(follow(value))
    if (error === null || depth > DEEPEST) return null
    const domain = follow(error.NSDomain)
    const code = follow(error.NSCode)
    if (typeof domain !== "string") return null
    const info = dictionary(follow(error.NSUserInfo))
    const keys = info?.["NS.keys"]
    const values = info?.["NS.objects"]
    const details = new Map<string, PlistValue | undefined>()
    if (Array.isArray(keys) && Array.isArray(values)) {
      keys.forEach((key, index) => {
        const name = follow(key)
        if (typeof name === "string") details.set(name, values[index])
      })
    }
    const reason = REASONS.map(name => follow(details.get(name))).find((text): text is string => typeof text === "string" && text.length > 0)
    const cause = describe(details.get("NSUnderlyingError"), depth + 1)
    return `${domain} ${String(code)}${reason === undefined ? "" : ` ${reason}`}${cause === null ? "" : ` ← ${cause}`}`
  }

  const top = dictionary(root?.$top)
  for (const value of Object.values(top ?? {})) {
    const text = describe(value, 0)
    if (text !== null) return text
  }
  return null
}
