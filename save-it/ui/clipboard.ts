import { Script } from "scripting"
import { parseTelegramLink } from "../telegram/links"

export interface ClipboardPort {
  ensureAccess(): Promise<boolean>
  granted(): boolean
  markGranted(value: boolean): void
  hasLink(): Promise<boolean>
  changeCount(): Promise<number>
  readString(): Promise<string | null>
  consumedCount(): number | null
  markConsumed(count: number): void
}

const CONSUMED_KEY = "clipboard.consumedChangeCount"
const GRANTED_KEY = "clipboard.granted"

async function readText(): Promise<string | null> {
  const url: unknown = await Pasteboard.getURL()
  if (typeof url === "string") return url
  const text: unknown = await Pasteboard.getString()
  return typeof text === "string" ? text : null
}

export function createSystemClipboard(): ClipboardPort {
  return {
    async ensureAccess() {
      const granted = await Script.requestAccess(["clipboard"])
      return granted.includes("clipboard")
    },
    granted() {
      return Storage.get<string>(GRANTED_KEY) === "1"
    },
    markGranted(value) {
      if (value) Storage.set(GRANTED_KEY, "1")
      else Storage.remove(GRANTED_KEY)
    },
    async hasLink() {
      const text = await readText()
      return text !== null && parseTelegramLink(text.trim()) !== null
    },
    changeCount: () => Pasteboard.changeCount,
    readString: readText,
    consumedCount() {
      const v = Storage.get<number>(CONSUMED_KEY)
      return typeof v === "number" ? v : null
    },
    markConsumed(count) {
      Storage.set(CONSUMED_KEY, count)
    },
  }
}
