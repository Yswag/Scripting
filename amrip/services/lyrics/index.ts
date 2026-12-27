import type { AbortSignal } from "scripting"
import { decodeEntities } from "../encoding"
import type { AmpClient, AmpLyricsOptions } from "../apple/amp"

export interface LyricsSegment {
  text: string
  start: number | null
  end: number | null
}

export interface LyricsLine {
  text: string
  start: number | null
  end: number | null
  segments: LyricsSegment[]
}

interface XmlNode {
  tag: string
  attrs: { [name: string]: string }
  children: XmlNode[]
  text: string
  tail: string
}

function localName(tag: string): string {
  const colon = tag.indexOf(":")
  return colon < 0 ? tag : tag.slice(colon + 1)
}

function parseAttributes(text: string): { [name: string]: string } {
  const attrs: { [name: string]: string } = {}
  const pattern = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match = pattern.exec(text)
  while (match !== null) {
    attrs[match[1]] = decodeEntities(match[2] ?? match[3] ?? "")
    match = pattern.exec(text)
  }
  return attrs
}

function findTagEnd(xml: string, start: number): number {
  let quote: string | null = null
  for (let index = start + 1; index < xml.length; index += 1) {
    const character = xml[index]
    if (quote !== null) {
      if (character === quote) quote = null
      continue
    }
    if (character === "\"" || character === "'") {
      quote = character
      continue
    }
    if (character === ">") return index
  }
  throw new Error("lyrics: unterminated XML tag")
}

function parseXml(xml: string): XmlNode {
  const document: XmlNode = { tag: "#document", attrs: {}, children: [], text: "", tail: "" }
  const stack: XmlNode[] = [document]
  const appendText = (node: XmlNode, raw: string): void => {
    if (raw === "") return
    const text = decodeEntities(raw)
    if (node.children.length === 0) node.text += text
    else node.children[node.children.length - 1].tail += text
  }
  let index = xml.startsWith("\ufeff") ? 1 : 0
  while (index < xml.length) {
    const lt = xml.indexOf("<", index)
    if (lt < 0) {
      appendText(stack[stack.length - 1], xml.slice(index))
      break
    }
    if (lt > index) appendText(stack[stack.length - 1], xml.slice(index, lt))
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4)
      if (end < 0) throw new Error("lyrics: unterminated XML comment")
      index = end + 3
      continue
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9)
      if (end < 0) throw new Error("lyrics: unterminated XML CDATA")
      const node = stack[stack.length - 1]
      const raw = xml.slice(lt + 9, end)
      if (node.children.length === 0) node.text += raw
      else node.children[node.children.length - 1].tail += raw
      index = end + 3
      continue
    }
    if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt + 2)
      if (end < 0) throw new Error("lyrics: unterminated XML processing instruction")
      index = end + 2
      continue
    }
    const gt = findTagEnd(xml, lt)
    const inner = xml.slice(lt + 1, gt)
    if (inner.startsWith("!")) {
      index = gt + 1
      continue
    }
    if (inner.startsWith("/")) {
      if (stack.length <= 1) throw new Error("lyrics: unexpected closing tag")
      stack.pop()
      index = gt + 1
      continue
    }
    const selfClosing = inner.endsWith("/")
    const content = selfClosing ? inner.slice(0, -1) : inner
    const space = /\s/.exec(content)
    const name = space === null ? content : content.slice(0, space.index)
    const attrs = space === null ? {} : parseAttributes(content.slice(space.index + 1))
    const node: XmlNode = { tag: name, attrs, children: [], text: "", tail: "" }
    stack[stack.length - 1].children.push(node)
    if (!selfClosing) stack.push(node)
    index = gt + 1
  }
  return document
}

function descendants(node: XmlNode, out: XmlNode[] = []): XmlNode[] {
  out.push(node)
  for (const child of node.children) descendants(child, out)
  return out
}

function iterText(node: XmlNode): string {
  let out = node.text
  for (const child of node.children) out += iterText(child) + child.tail
  return out
}

function milliseconds(value: string | undefined): number | null {
  if (value === undefined || value === "") return null
  let seconds: number
  if (value.endsWith("ms")) {
    seconds = Number(value.slice(0, -2)) / 1000
  } else if (value.endsWith("s")) {
    seconds = Number(value.slice(0, -1))
  } else {
    const pieces = value.split(":")
    if (pieces.length > 3) throw new Error("lyrics: invalid TTML timestamp")
    seconds = 0
    for (let index = 0; index < pieces.length; index += 1) {
      seconds += Number(pieces[pieces.length - 1 - index]) * 60 ** index
    }
  }
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error("lyrics: invalid TTML timestamp")
  return Math.round(seconds * 1000)
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

function lrcStamp(ms: number): string {
  const totalCentiseconds = Math.floor((ms + 5) / 10)
  const minutes = Math.floor(totalCentiseconds / 6000)
  const rest = totalCentiseconds % 6000
  const seconds = Math.floor(rest / 100)
  return `${pad2(minutes)}:${pad2(seconds)}.${pad2(rest % 100)}`
}

function srtStamp(ms: number): string {
  const hours = Math.floor(ms / 3600000)
  const minutes = Math.floor((ms % 3600000) / 60000)
  const seconds = Math.floor((ms % 60000) / 1000)
  const millis = ms % 1000
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)},${String(millis).padStart(3, "0")}`
}

function parseLine(p: XmlNode): LyricsLine {
  const text = iterText(p).trim()
  const parts: LyricsSegment[] = []
  const collect = (element: XmlNode): void => {
    const timed = localName(element.tag) === "span"
    const start = timed ? milliseconds(element.attrs.begin) : null
    const end = timed ? milliseconds(element.attrs.end) : null
    if (element.text !== "") parts.push({ text: element.text, start, end })
    for (const child of element.children) {
      collect(child)
      if (child.tail !== "") {
        const last = parts[parts.length - 1]
        if (last !== undefined) last.text += child.tail
        else parts.push({ text: child.tail, start: null, end: null })
      }
    }
  }
  collect(p)
  const segments = parts.some(part => part.start !== null) ? parts : []
  let start = milliseconds(p.attrs.begin)
  let end = milliseconds(p.attrs.end)
  if (start === null) {
    const first = segments.find(segment => segment.start !== null)
    if (first !== undefined) start = first.start
  }
  if (end === null) {
    for (let index = segments.length - 1; index >= 0; index -= 1) {
      if (segments[index].end !== null) {
        end = segments[index].end
        break
      }
    }
  }
  return { text, start, end, segments }
}

export type LyricsFormat = "lrc" | "enhanced-lrc" | "srt" | "ttml" | "enhanced-ttml" | "text"

const EXTENSIONS: Record<LyricsFormat, string> = {
  lrc: ".lrc",
  "enhanced-lrc": ".lrc",
  srt: ".srt",
  ttml: ".ttml",
  "enhanced-ttml": ".ttml",
  text: ".txt",
}

export const LYRICS_EXTENSIONS: string[] = [...new Set(Object.values(EXTENSIONS))]

export function lyricsExtension(format: LyricsFormat): string {
  return EXTENSIONS[format]
}

export function needsSyllableLyrics(format: LyricsFormat): boolean {
  return format === "enhanced-lrc" || format === "enhanced-ttml"
}

export class LyricsFormatUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "LyricsFormatUnavailableError"
  }
}

export class Lyrics {
  readonly stanzas: LyricsLine[][]
  readonly language: string | null
  readonly syllable: boolean
  private readonly sourceTtml: string

  private constructor(stanzas: LyricsLine[][], sourceTtml: string, language: string | null, syllable: boolean) {
    this.stanzas = stanzas
    this.sourceTtml = sourceTtml
    this.language = language
    this.syllable = syllable
  }

  static fromTtml(xml: string, options: { syllable?: boolean } = {}): Lyrics {
    const document = parseXml(xml)
    const root = document.children.find(child => localName(child.tag) === "tt")
    if (root === undefined) throw new Error("lyrics: expected a TTML document")
    const stanzas: LyricsLine[][] = []
    for (const node of descendants(root)) {
      if (localName(node.tag) !== "div") continue
      const lines: LyricsLine[] = []
      for (const child of node.children) {
        if (localName(child.tag) === "p") lines.push(parseLine(child))
      }
      if (lines.length > 0) stanzas.push(lines)
    }
    if (stanzas.length === 0) {
      const lines: LyricsLine[] = []
      for (const node of descendants(root)) {
        if (localName(node.tag) === "p") lines.push(parseLine(node))
      }
      if (lines.length > 0) stanzas.push(lines)
    }
    return new Lyrics(stanzas, xml, root.attrs["xml:lang"] ?? null, options.syllable === true)
  }

  get lines(): LyricsLine[] {
    const out: LyricsLine[] = []
    for (const stanza of this.stanzas) for (const line of stanza) out.push(line)
    return out
  }

  get isSynced(): boolean {
    return this.lines.some(line => line.start !== null)
  }

  get isSyllableSynced(): boolean {
    return this.lines.some(line => line.segments.some(segment => segment.start !== null))
  }

  plainText(): string {
    return this.stanzas.map(stanza => stanza.map(line => line.text).join("\n")).join("\n\n")
  }

  lrc(enhanced: boolean = this.syllable): string {
    const values: string[] = []
    for (const line of this.lines) {
      const prefix = line.start !== null ? `[${lrcStamp(line.start)}]` : ""
      if (enhanced && line.segments.length > 0) {
        const content = line.segments
          .map(segment => (segment.start !== null ? `<${lrcStamp(segment.start)}>` : "") + segment.text)
          .join("")
        values.push(prefix + content.trim())
      } else {
        values.push(prefix + line.text)
      }
    }
    return values.join("\n")
  }

  srt(): string {
    const timed = this.lines.filter(line => line.start !== null && line.end !== null)
    return timed
      .map((line, index) => `${index + 1}\n${srtStamp(line.start as number)} --> ${srtStamp(line.end as number)}\n${line.text}`)
      .join("\n\n")
  }

  ttml(): string {
    return this.sourceTtml
  }

  render(format: LyricsFormat, options: { embedded?: boolean } = {}): string {
    try {
      return this.convert(format)
    } catch (error) {
      if (!(error instanceof LyricsFormatUnavailableError) || options.embedded !== true) throw error
      return this.convert(this.isSynced ? "lrc" : "text")
    }
  }

  private convert(format: LyricsFormat): string {
    if (format === "text") return this.plainText()
    if (format === "ttml" || format === "enhanced-ttml") {
      if (format === "enhanced-ttml" && (!this.syllable || !this.isSyllableSynced)) {
        throw new LyricsFormatUnavailableError("Syllable-timed TTML is unavailable")
      }
      return this.ttml()
    }
    if (format === "lrc" || format === "enhanced-lrc") {
      if (!this.isSynced) throw new LyricsFormatUnavailableError("LRC requires synchronized lyrics")
      return this.lrc(format === "enhanced-lrc")
    }
    if (!this.lines.some(line => line.start !== null && line.end !== null)) {
      throw new LyricsFormatUnavailableError("SRT requires lines with start and end timestamps")
    }
    return this.srt()
  }
}

export async function fetchLyrics(amp: AmpClient, trackId: string, options: AmpLyricsOptions = {}, signal?: AbortSignal): Promise<Lyrics | null> {
  const ttml = await amp.lyricsTtml(trackId, options, signal)
  if (ttml === null) return null
  return Lyrics.fromTtml(ttml, { syllable: options.syllable === true })
}
