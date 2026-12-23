import { profileOf, type SourceProfile } from "./parse"

export interface SourceHead {
  profile: SourceProfile | null
  complete: boolean
}

const STRING = '"[^"\\\\]*(?:\\\\[^][^"\\\\]*)*"'

export function parseSourceHead(text: string): SourceHead {
  const { fields, reachedApps } = fieldsBeforeApps(text)
  const profile = profileOf(fields, [])
  return {
    profile,
    complete: reachedApps && profile?.iconURL !== undefined && profileOf({ ...fields, description: undefined }, [])?.summary !== undefined,
  }
}

function fieldsBeforeApps(text: string): { fields: Record<string, unknown>, reachedApps: boolean } {
  const fields: Record<string, unknown> = {}
  const open = /^\uFEFF?\s*\{/.exec(text)
  if (open === null) return { fields, reachedApps: false }
  const key = new RegExp(`\\s*(${STRING})\\s*:\\s*`, "y")
  const separator = /\s*,/y
  let at = open[0].length
  while (true) {
    key.lastIndex = at
    const match = key.exec(text)
    if (match === null) return { fields, reachedApps: false }
    const name = parsed(match[1])
    if (name === "apps") return { fields, reachedApps: text[key.lastIndex] === "[" }
    const end = endOfValue(text, key.lastIndex)
    if (end === null) return { fields, reachedApps: false }
    separator.lastIndex = end
    if (!separator.test(text)) return { fields, reachedApps: false }
    const first = text[key.lastIndex]
    if (typeof name === "string" && first !== "{" && first !== "[") fields[name] = parsed(text.slice(key.lastIndex, end))
    at = separator.lastIndex
  }
}

function endOfValue(text: string, start: number): number | null {
  const first = text[start]
  if (first !== "{" && first !== "[") {
    const scalar = new RegExp(`${STRING}|[^\\s,"{}\\[\\]]+`, "y")
    scalar.lastIndex = start
    return scalar.test(text) ? scalar.lastIndex : null
  }
  const token = new RegExp(`${STRING}|["{}\\[\\]]`, "g")
  token.lastIndex = start
  let depth = 0
  for (let match = token.exec(text); match !== null; match = token.exec(text)) {
    if (match[0] === '"') return null
    if (match[0] === "{" || match[0] === "[") depth++
    else if ((match[0] === "}" || match[0] === "]") && --depth === 0) return token.lastIndex
  }
  return null
}

function parsed(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}
