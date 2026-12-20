/**
 * 官方線上更新通道（遊戲 v0.9.2 起）：https://rich.areu.pro/u
 *
 *   latest.json      { version, shell, notes }
 *   m/<version>.json { version, shell, files: { 路徑: [SHA-256 前 32 碼, 位元組] } }
 *   f/<hash>         檔案本體，內容定址
 *
 * 遊戲自己的 update.ts 只在 Capacitor 原生層啟用（要靠 Filesystem 外掛才有地方存），
 * 在 Scripting 裡 `store()` 永遠是 null，也就永遠回「沒有更新」。所以由這裡接手。
 *
 * 只換跟本機 update-base.json 不同的檔：1.0.0 → 1.0.1.5 實測幾十個檔、5 MB 出頭，
 * 而不是重下 1.35 GB 的 ipa。
 */
import { fetch } from "scripting"
import { readMeta, readSitemap, type InstallMeta, type Step } from "./install"
import { metaFile, sitemapFile, wwwRoot } from "./paths"

const SERVER: string = "https://rich.areu.pro/u"

/** 遊戲自帶的檔案清單，同時是下一次比對的基準。 */
const baseFile: string = `${wwwRoot}/update-base.json`

/** 一批只有幾 MB，開太多條只是排隊。 */
const CONCURRENCY: number = 4

type Files = Record<string, [string, number]>

interface Manifest {
  version: string
  shell: number
  files: Files
}

interface Latest {
  version: string
  shell?: number
}

export type UpdatePlan =
  | { kind: "none" }
  /** 只換有變的檔。存檔在 IndexedDB 上，不在 www，不會被碰到。 */
  | { kind: "patch"; version: string; shell: number; files: Files; bytes: number; count: number }
  /** 沒有基準清單，或官方改了原生部分 → 只能整包換。 */
  | { kind: "installer"; version: string }

/** 確定有得更新時的樣子（首頁的狀態用，不會是 none）。 */
export type AvailableUpdate = Exclude<UpdatePlan, { kind: "none" }>

/** "0.9.10" > "0.9.9"；GitHub 的 tag 帶 `v` 前綴。 */
export function newer(a: string, b: string): boolean {
  const x: number[] = a.replace(/^v/, "").split(".").map(Number)
  const y: number[] = b.replace(/^v/, "").split(".").map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p: number = x[i] || 0
    const q: number = y[i] || 0
    if (p !== q) return p > q
  }
  return false
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url)
    if (!response.ok) return null
    return (await response.json()) as T
  } catch {
    return null
  }
}

function readBase(): Manifest | null {
  try {
    if (!FileManager.existsSync(baseFile)) return null
    const raw: Manifest = JSON.parse(FileManager.readAsStringSync(baseFile)) as Manifest
    if (typeof raw.version !== "string" || typeof raw.files !== "object") return null
    return raw
  } catch {
    return null
  }
}

/** 只查、不寫：有沒有新版，以及能不能只換幾個檔。 */
export async function planUpdate(): Promise<UpdatePlan> {
  const base: Manifest | null = readBase()
  const local: string | undefined = base?.version ?? readMeta()?.version
  if (local === undefined) return { kind: "none" }

  const latest: Latest | null = await getJson<Latest>(`${SERVER}/latest.json`)
  if (latest === null || typeof latest.version !== "string") return { kind: "none" }
  if (!newer(latest.version, local)) return { kind: "none" }

  const shell: number = latest.shell ?? 1
  if (base === null || shell > (base.shell ?? 1)) return { kind: "installer", version: latest.version }

  const manifest: Manifest | null = await getJson<Manifest>(`${SERVER}/m/${latest.version}.json`)
  if (manifest === null) return { kind: "installer", version: latest.version }

  // m/<version>.json 是「自基準以來變更過的檔」的累積清單，跟本機 hash 相同就跳過。
  const files: Files = {}
  let bytes: number = 0
  let count: number = 0
  for (const [path, entry] of Object.entries(manifest.files)) {
    if (base.files[path]?.[0] === entry[0]) continue
    files[path] = entry
    bytes += entry[1]
    count++
  }
  if (count === 0) return { kind: "none" }
  return { kind: "patch", version: latest.version, shell, files, bytes, count }
}

async function fetchFile(hash: string): Promise<Uint8Array> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(`${SERVER}/f/${hash}`)
      if (!response.ok) continue
      const data = await response.data()
      if (Crypto.sha256(data).toHexString().slice(0, 32) !== hash) continue
      return new Uint8Array(data.toArrayBuffer())
    } catch { /* 重試 */ }
  }
  throw new Error("下載更新時網路中斷，請稍後再試")
}

/**
 * 換上新版。順序有意義：先寫除了 index.html 以外的檔——舊的 index.html 引用的仍是舊 hash 檔，
 * 那些檔案還在，所以中途失敗遊戲照樣開得起來；index.html 最後換，換完才是新版。
 */
export async function applyPatch(
  plan: Extract<UpdatePlan, { kind: "patch" }>,
  step: (step: Step) => void,
): Promise<void> {
  const known: Set<string> = new Set(readSitemap() ?? [])
  const entries: Array<[string, [string, number]]> = Object.entries(plan.files)
  for (const [path] of entries) {
    if (path.startsWith("/") || path.includes("..")) throw new Error("更新檔案的路徑有誤")
  }

  step({ label: "下載更新", fraction: 0, detail: `0 / ${entries.length} 個檔案` })

  const got: Map<string, Uint8Array> = new Map()
  let done: number = 0
  let cursor: number = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const at: number = cursor++
      if (at >= entries.length) return
      const [path, entry] = entries[at]
      got.set(path, await fetchFile(entry[0]))
      done++
      step({ label: "下載更新", fraction: done / entries.length, detail: `${done} / ${entries.length} 個檔案` })
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, entries.length) }, () => worker()))

  step({ label: "換上新版", fraction: null })

  // 先放路由（指向還沒寫的檔也無害，舊的 index.html 不會引用它們），
  // 再寫檔案，index.html 最後——所以任何時刻斷掉，開起來的都還是完整的一版。
  const sitemap: string[] = [...known]
  let addedBytes: number = 0
  for (const [path, bytes] of got) {
    if (known.has(path)) continue
    known.add(path)
    sitemap.push(path)
    addedBytes += bytes.length
  }
  FileManager.writeAsStringSync(sitemapFile, JSON.stringify(sitemap))

  const ordered: string[] = [...got.keys()].sort(
    (a: string, b: string) => Number(a === "index.html") - Number(b === "index.html"),
  )
  for (const path of ordered) {
    const bytes: Uint8Array | undefined = got.get(path)
    if (bytes === undefined) continue
    const target: string = `${wwwRoot}/${path}`
    FileManager.createDirectorySync(target.slice(0, target.lastIndexOf("/")), true)
    FileManager.writeAsBytesSync(target, bytes)
  }

  // 基準清單是「合併」不是「取代」：沒變的檔要留著原本的 hash，
  // 否則下一次比對會把它們全當成「本機沒有」。
  const merged: Manifest = {
    version: plan.version,
    shell: plan.shell,
    files: { ...readBase()?.files, ...plan.files },
  }
  FileManager.writeAsStringSync(baseFile, JSON.stringify(merged))

  const meta: InstallMeta | null = readMeta()
  if (meta !== null) {
    const next: InstallMeta = {
      files: known.size,
      bytes: meta.bytes + addedBytes,
      version: plan.version,
    }
    FileManager.writeAsStringSync(metaFile, JSON.stringify(next))
  }
}
