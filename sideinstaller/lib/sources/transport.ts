import { fetch } from "scripting"
import { concat, fromUtf8, sha256, toHex, utf8 } from "../util"
import type { GetHead } from "./directory"
import type { GetText, SourceCache } from "./library"

const HEAD_LIMIT = 64 * 1024
const HEAD_TIMEOUT = 5

async function request(url: string, timeout: number): Promise<any> {
  return await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "SideInstaller" },
    timeout,
    debugLabel: "source",
  })
}

export const getText: GetText = async url => {
  const response = await request(url, 30)
  return { status: response.status, body: fromUtf8(new Uint8Array(await response.arrayBuffer())) }
}

export const getHead: GetHead = async (url, enough) => {
  const response = await request(url, HEAD_TIMEOUT)
  const reader = response.body.getReader()
  let bytes: Uint8Array = new Uint8Array(0)
  while (true) {
    const { done, value } = await reader.read()
    if (done) return { status: response.status, body: fromUtf8(bytes), ended: true }
    bytes = concat(bytes, value)
    const body = fromUtf8(bytes.subarray(0, wholeCharacters(bytes)))
    if (bytes.length >= HEAD_LIMIT || enough(body)) {
      await reader.cancel()
      return { status: response.status, body, ended: false }
    }
  }
}

export function wholeCharacters(bytes: Uint8Array): number {
  let start = bytes.length - 1
  while (start > 0 && bytes.length - start < 4 && (bytes[start] & 0xC0) === 0x80) start--
  const lead = bytes[start] ?? 0
  const width = lead >= 0xF0 ? 4 : lead >= 0xE0 ? 3 : lead >= 0xC0 ? 2 : 1
  return start + width > bytes.length ? start : bytes.length
}

function fm(): any {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new Error("this build has no file access")
  return manager
}

export function fileCache(directory = `${fm().documentsDirectory}/Sources`): SourceCache {
  const pathOf = (url: string) => `${directory}/${toHex(sha256(utf8(url)))}.json`
  return {
    read(url) {
      const path = pathOf(url)
      return fm().existsSync(path) ? fm().readAsStringSync(path) : null
    },
    write(url, body) {
      if (!fm().existsSync(directory)) fm().createDirectorySync(directory, true)
      fm().writeAsStringSync(pathOf(url), body)
    },
    remove(url) {
      const path = pathOf(url)
      if (fm().existsSync(path)) fm().removeSync(path)
    },
  }
}
