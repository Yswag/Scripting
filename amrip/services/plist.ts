import { fromBase64, toBase64, type Bytes } from "./encoding"

export type PlistValue = string | number | boolean | Bytes | PlistValue[] | { [key: string]: PlistValue }

export function encodePlist(value: PlistValue): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${encodeValue(value)}</plist>`
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function unescapeXml(text: string): string {
  return text.replace(/&(amp|lt|gt|apos|quot);/g, (_, name: string) => {
    if (name === "amp") return "&"
    if (name === "lt") return "<"
    if (name === "gt") return ">"
    if (name === "apos") return "'"
    return "\""
  })
}

function encodeValue(value: PlistValue): string {
  if (typeof value === "string") return `<string>${escapeXml(value)}</string>`
  if (typeof value === "boolean") return value ? "<true/>" : "<false/>"
  if (typeof value === "number") return Number.isInteger(value) ? `<integer>${value}</integer>` : `<real>${value}</real>`
  if (value instanceof Uint8Array) return `<data>${toBase64(value)}</data>`
  if (Array.isArray(value)) return `<array>${value.map(encodeValue).join("")}</array>`
  const entries = Object.entries(value).map(([key, item]) => `<key>${escapeXml(key)}</key>${encodeValue(item)}`)
  return `<dict>${entries.join("")}</dict>`
}

interface Cursor {
  text: string
  index: number
}

function skipWhitespace(cursor: Cursor): void {
  while (cursor.index < cursor.text.length && /\s/.test(cursor.text[cursor.index])) cursor.index += 1
}

function expectTag(cursor: Cursor, tag: string): void {
  if (!cursor.text.startsWith(tag, cursor.index)) throw new Error(`plist: expected ${tag}`)
  cursor.index += tag.length
}

function textUntil(cursor: Cursor, close: string): string {
  const end = cursor.text.indexOf(close, cursor.index)
  if (end < 0) throw new Error(`plist: missing ${close}`)
  const value = cursor.text.slice(cursor.index, end)
  cursor.index = end + close.length
  return value
}

function readValue(cursor: Cursor): PlistValue {
  skipWhitespace(cursor)
  const head = cursor.text.slice(cursor.index, cursor.index + 16)
  if (head.startsWith("<dict/>")) {
    cursor.index += 7
    return {}
  }
  if (head.startsWith("<dict>")) {
    cursor.index += 6
    return readDict(cursor)
  }
  if (head.startsWith("<array/>")) {
    cursor.index += 8
    return []
  }
  if (head.startsWith("<array>")) {
    cursor.index += 7
    return readArray(cursor)
  }
  if (head.startsWith("<true/>")) {
    cursor.index += 7
    return true
  }
  if (head.startsWith("<false/>")) {
    cursor.index += 8
    return false
  }
  if (head.startsWith("<string/>")) {
    cursor.index += 9
    return ""
  }
  if (head.startsWith("<string>")) {
    cursor.index += 8
    return unescapeXml(textUntil(cursor, "</string>"))
  }
  if (head.startsWith("<integer>")) {
    cursor.index += 9
    return parseInt(textUntil(cursor, "</integer>").trim(), 10)
  }
  if (head.startsWith("<real>")) {
    cursor.index += 6
    return parseFloat(textUntil(cursor, "</real>").trim())
  }
  if (head.startsWith("<data/>")) {
    cursor.index += 7
    return new Uint8Array(0)
  }
  if (head.startsWith("<data>")) {
    cursor.index += 6
    return fromBase64(textUntil(cursor, "</data>"))
  }
  if (head.startsWith("<date>")) {
    cursor.index += 6
    return textUntil(cursor, "</date>")
  }
  throw new Error("plist: unsupported value")
}

function readDict(cursor: Cursor): Record<string, PlistValue> {
  const result: Record<string, PlistValue> = {}
  for (;;) {
    skipWhitespace(cursor)
    if (cursor.text.startsWith("</dict>", cursor.index)) {
      cursor.index += 7
      return result
    }
    expectTag(cursor, "<key>")
    const key = unescapeXml(textUntil(cursor, "</key>"))
    result[key] = readValue(cursor)
  }
}

function readArray(cursor: Cursor): PlistValue[] {
  const result: PlistValue[] = []
  for (;;) {
    skipWhitespace(cursor)
    if (cursor.text.startsWith("</array>", cursor.index)) {
      cursor.index += 8
      return result
    }
    result.push(readValue(cursor))
  }
}

export function parseXmlPlist(xml: string): PlistValue {
  const open = xml.indexOf("<plist")
  if (open < 0) throw new Error("plist: not an XML plist")
  const openEnd = xml.indexOf(">", open)
  const close = xml.lastIndexOf("</plist>")
  if (openEnd < 0 || close < 0) throw new Error("plist: malformed document")
  const cursor: Cursor = { text: xml.slice(openEnd + 1, close), index: 0 }
  const value = readValue(cursor)
  skipWhitespace(cursor)
  return value
}

export function isPlistDict(value: PlistValue): value is { [key: string]: PlistValue } {
  return typeof value === "object" && value !== null && !(value instanceof Uint8Array) && !Array.isArray(value)
}
