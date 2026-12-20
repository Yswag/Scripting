import { fetch } from "scripting"
import { fromUtf8, sha256, toHex, utf8 } from "../util"
import type { GetText, SourceCache } from "./library"

export const getText: GetText = async url => {
  const response: any = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "SideInstaller" },
    timeout: 30,
    debugLabel: "source",
  })
  return { status: response.status, body: fromUtf8(new Uint8Array(await response.arrayBuffer())) }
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
