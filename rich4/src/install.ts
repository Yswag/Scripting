import { latestIpa } from "./release"
import { formatBytes } from "./format"
import { assetCover, dataRoot, metaFile, sitemapFile, tmpRoot, wwwRoot } from "./paths"

const queueId: string = "rich4"

export interface InstallMeta {
  /** 檔案數 */
  files: number
  /** 總位元組 */
  bytes: number
  /** 安裝時的 release 版號；自己建置或舊安裝沒有這個值 */
  version?: string
}

/** fraction 為 null 代表「不知道進度」，UI 顯示轉圈。 */
export interface Step {
  label: string
  fraction: number | null
  detail?: string
}

interface Listing {
  root: string
  files: string[]
  bytes: number
}

export function isInstalled(): boolean {
  return FileManager.existsSync(`${wwwRoot}/index.html`)
}

export function removeInstall(): void {
  FileManager.removeSync(wwwRoot)
  try { if (FileManager.existsSync(`${wwwRoot}.old`)) FileManager.removeSync(`${wwwRoot}.old`) } catch { /* 下次開場再清 */ }
  for (const file of [sitemapFile, metaFile]) {
    if (FileManager.existsSync(file)) FileManager.removeSync(file)
  }
}

export function hasIndex(): boolean {
  return FileManager.existsSync(sitemapFile) && FileManager.existsSync(metaFile)
}

export function readMeta(): InstallMeta | null {
  try {
    return FileManager.existsSync(metaFile) ? (JSON.parse(FileManager.readAsStringSync(metaFile)) as InstallMeta) : null
  } catch {
    return null
  }
}

/** 供檔用的相對路徑清單；沒有索引就回 null（呼叫端要自己去 buildIndex）。 */
export function readSitemap(): string[] | null {
  try {
    if (!FileManager.existsSync(sitemapFile)) return null
    return JSON.parse(FileManager.readAsStringSync(sitemapFile)) as string[]
  } catch {
    return null
  }
}

/** 讓 SwiftUI 有機會把畫面畫出來。 */
export function yieldToUI(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, 16))
}

/** 清掉上一次被中斷留下的東西：解壓暫存，以及下載佇列裡的任務與檔案。 */
export async function cleanupStale(): Promise<void> {
  try {
    if (FileManager.existsSync(tmpRoot)) FileManager.removeSync(tmpRoot)
  } catch { /* 刪不掉就算了 */ }
  try {
    const old: string = `${wwwRoot}.old`
    if (FileManager.existsSync(old)) {
      // 上次死在兩個 rename 之間（www 不在、old 在）：那才是遊戲本體，先救回來。
      if (FileManager.existsSync(wwwRoot)) FileManager.removeSync(old)
      else FileManager.renameSync(old, wwwRoot)
    }
  } catch { /* 同上 */ }

  try {
    const queue = await DownloadManager.open({ identifier: queueId, mode: "foreground" })
    try { await queue.cancelAll() } catch { /* 沒有東西 */ }
    // deleteFile: 連已經發佈的檔案一起刪（例如下載完但還沒搬走就被殺了）
    try { await queue.removeAll({ deleteFile: true }) } catch { /* 同上 */ }
    try { await queue.clearCache() } catch { /* 同上 */ }
    queue.dispose()
  } catch { /* 佇列開不起來就算了 */ }
}

/** 一鍵安裝：抓 release → 下載 → 解壓 → 索引。 */
export async function installFromRelease(step: (step: Step) => void): Promise<void> {
  step({ label: "取得版本資訊", fraction: null })
  const asset = await latestIpa()

  step({ label: "下載中", fraction: 0 })
  const archive: string = await download(asset.url, asset.name, step)

  try {
    const listing: Listing | null = await extractAndPlace(archive, step)
    await finishIndex(listing, step, asset.version)
  } finally {
    try { if (FileManager.existsSync(archive)) FileManager.removeSync(archive) } catch { /* 留在 tmp 也無妨 */ }
  }
}

/** 有 zip 內建清單就直接寫索引；沒有才掃磁碟（四萬個檔案約 19 秒）。 */
async function finishIndex(listing: Listing | null, step: (step: Step) => void, version?: string): Promise<void> {
  if (listing !== null) {
    step({ label: "建立檔案索引", fraction: null })
    writeIndex(listing.files, listing.bytes, version)
    return
  }
  step({ label: "建立檔案索引（要掃磁碟，約 20 秒）", fraction: 0 })
  await buildIndex((fraction: number) => step({ label: "建立檔案索引（要掃磁碟）", fraction }), version)
}

function writeIndex(files: string[], bytes: number, version?: string): void {
  const kept: string | undefined = version ?? readMeta()?.version
  const meta: InstallMeta = { files: files.length, bytes, ...(kept === undefined ? {} : { version: kept }) }
  FileManager.createDirectorySync(dataRoot, true)
  FileManager.writeAsStringSync(sitemapFile, JSON.stringify(files))
  FileManager.writeAsStringSync(metaFile, JSON.stringify(meta))
}

async function download(url: string, name: string, step: (step: Step) => void): Promise<string> {
  // 多條 Range 連線抓同一個檔案（GitHub Releases 走 S3，支援 Range）。
  // 只在前景模式有效；切割太小反而增加請求數，4 MiB 是實測常用的平衡點。
  const tweak = { maxConnectionsPerTask: 4, chunkSize: 4 * 1024 * 1024, progressInterval: 0.3 }
  const queue = await openQueue(tweak)
  try {
    // 佇列是持久的：上次中斷的任務會留在裡面（狀態 suspended），新任務排在它後面就永遠不動。
    try { await queue.cancelAll() } catch { /* 沒有東西可取消 */ }
    try { await queue.removeAll({ deleteFile: true }) } catch { /* 同上 */ }

    const task = await queue.download({ url })

    const live = { done: 0, total: 0, fraction: 0, speed: 0 }
    let dirty: boolean = false
    task.onProgress = (progress) => {
      live.done = progress.completedBytes
      live.total = progress.totalBytes ?? 0
      live.fraction = progress.fractionCompleted ?? (live.total > 0 ? live.done / live.total : 0)
      live.speed = progress.bytesPerSecond
      dirty = true
    }

    // 原生執行緒的回呼不一定會觸發重畫，交給 JS 計時器轉發。
    const reporter: number = setInterval(() => {
      if (!dirty) return
      dirty = false
      step({
        label: "下載中",
        fraction: live.fraction,
        detail: `${formatBytes(live.done)} / ${live.total > 0 ? formatBytes(live.total) : "?"} · ${formatBytes(live.speed)}/s`,
      })
    }, 250)

    // 切到別的 App 時前景任務會被系統暫停，回來自己叫醒它。
    const watchdog: number = setInterval(() => {
      void task.getSnapshot().then((snapshot) => {
        if (snapshot.state === "suspended") void task.resume()
      }).catch(() => {})
    }, 2000)

    try {
      return await task.waitUntilFinished()
    } finally {
      clearInterval(reporter)
      clearInterval(watchdog)
    }
  } finally {
    try { await queue.removeAll({ deleteFile: false }) } catch { /* 已經清掉了 */ }
    queue.dispose()
  }
}

/** 佇列是持久的：選項和上次不一致會被拒，所以退回預設再改設定。 */
async function openQueue(tweak: {
  maxConnectionsPerTask: number
  chunkSize: number
  progressInterval: number
}): Promise<DownloadManager.Queue> {
  try {
    return await DownloadManager.open({ identifier: queueId, mode: "foreground", ...tweak })
  } catch {
    const queue = await DownloadManager.open({ identifier: queueId, mode: "foreground" })
    try { await queue.updateConfiguration(tweak) } catch { /* 改不動就用預設 */ }
    return queue
  }
}

/** 首頁封面圖：使用沙盒快取的專案封面（避免 iCloud 空格路徑），若無則自專案 assets 複製。 */
export function heroImage(): string | null {
  const cached: string = `${dataRoot}/cover.webp`
  if (FileManager.existsSync(cached)) return cached
  if (FileManager.existsSync(assetCover)) {
    try {
      FileManager.createDirectorySync(dataRoot, true)
      FileManager.copyFileSync(assetCover, cached)
      return cached
    } catch { /* 複製失敗則嘗試直接回傳 */ }
  }
  const dir: string = `${wwwRoot}/assets/hd/Data`
  try {
    const hit = FileManager.readDirectorySync(dir).find((name: string) => name.startsWith("9001-title"))
    return hit === undefined ? null : `${dir}/${hit}`
  } catch {
    return null
  }
}

/** 解壓並把網站搬到 wwwRoot；回傳 zip 內建清單（拿不到就回 null）。 */
async function extractAndPlace(archive: string, step: (step: Step) => void): Promise<Listing | null> {
  const listing: Listing | null = readListing(archive)

  FileManager.createDirectorySync(tmpRoot, true)
  const unpacked: string = `${tmpRoot}/ipa`
  // extractZip 要求目的地不存在
  if (FileManager.existsSync(unpacked)) FileManager.removeSync(unpacked)

  await extract(archive, unpacked, step)

  step({ label: "搬到定位", fraction: null })
  const webRoot: string | null = listing !== null
    ? (listing.root === "" ? unpacked : `${unpacked}/${listing.root}`)
    : findWebRoot(unpacked)
  if (webRoot === null || !FileManager.existsSync(webRoot)) {
    FileManager.removeSync(unpacked)
    throw new Error("這個安裝包裡找不到 index.html，不是 rich4-renew-app 的包")
  }
  // 先把舊的改名、再把新的搬進來：中途失敗才不會留下「什麼都沒有」。
  const old: string = `${wwwRoot}.old`
  if (FileManager.existsSync(wwwRoot)) {
    try { if (FileManager.existsSync(old)) FileManager.removeSync(old) } catch { /* 殘檔 */ }
    FileManager.renameSync(wwwRoot, old)
  }
  try {
    FileManager.renameSync(webRoot, wwwRoot)
  } catch (error) {
    try {
      if (!FileManager.existsSync(wwwRoot) && FileManager.existsSync(old)) FileManager.renameSync(old, wwwRoot)
    } catch { /* 回不去就只能重裝 */ }
    throw error
  }
  try { FileManager.removeSync(old) } catch { /* 首頁會再清一次 */ }
  FileManager.removeSync(unpacked)
  return listing
}

/**
 * 用 `Archive.extractZip`：原生解壓，實測 117 MB / 1002 個檔案 164 ms，
 * 逐筆 `extractTo` 是 2307 ms。代價是沒有百分比，但只花幾秒，轉圈就夠。
 */
async function extract(archive: string, unpacked: string, step: (step: Step) => void): Promise<void> {
  step({ label: "解壓縮", fraction: null })
  try {
    await Archive.extractZip({ sourcePath: archive, destinationPath: unpacked })
  } catch {
    // 退回路徑：清掉半成品再整包解一次
    if (FileManager.existsSync(unpacked)) FileManager.removeSync(unpacked)
    FileManager.createDirectorySync(unpacked, true)
    step({ label: "解壓縮（重試）", fraction: null })
    await FileManager.unzip(archive, unpacked)
  }
}

/** 直接讀 zip 的中央目錄，拿到網站根目錄、檔案清單與大小——不必掃磁碟。 */
function readListing(archive: string): Listing | null {
  try {
    const reader: Archive = Archive.openForMode(archive, "read")
    const entries: ArchiveEntry[] = reader.entries()

    const hits = entries.filter((entry) => entry.type === "file" && entry.path.endsWith("/index.html"))
    if (hits.length === 0) return null

    const scored = hits.map((entry) => {
      const root: string = entry.path.slice(0, entry.path.length - "/index.html".length)
      const name: string = root.slice(root.lastIndexOf("/") + 1)
      return { root, rank: name === "public" || name === "dist" || name === "www" ? 0 : 1, depth: root.split("/").length }
    })
    scored.sort((a, b) => a.rank - b.rank || a.depth - b.depth)
    const root: string = scored[0].root
    const prefix: string = root === "" ? "" : `${root}/`

    const files: string[] = []
    let bytes: number = 0
    for (const entry of entries) {
      if (entry.type !== "file" || !entry.path.startsWith(prefix)) continue
      const rel: string = entry.path.slice(prefix.length)
      if (rel === "") continue
      files.push(rel)
      bytes += entry.uncompressedSize
    }
    return { root, files, bytes }
  } catch {
    return null
  }
}

/**
 * 掃一遍 www：只 stat 一次就拿得到型別與大小。四萬個檔案約 19 秒，
 * 所以每 1000 個讓出一次執行緒，好讓進度條動。只有拿不到 zip 清單時才會走到這裡。
 */
export async function buildIndex(onProgress?: (fraction: number) => void, version?: string): Promise<InstallMeta> {
  const entries: string[] = FileManager.readDirectorySync(wwwRoot, true)
  const files: string[] = []
  let bytes: number = 0

  for (let i = 0; i < entries.length; i++) {
    const rel: string = entries[i]
    try {
      // 執行期實際回的是 "NSFileTypeRegular" / "NSFileTypeDirectory"（文件寫的是 file/directory）
      const stat: FileStat = FileManager.statSync(`${wwwRoot}/${rel}`)
      if (!stat.type.includes("Directory")) {
        files.push(rel)
        bytes += stat.size
      }
    } catch { /* 單一檔案讀不到就跳過 */ }
    if (i % 1000 === 999) {
      onProgress?.(i / entries.length)
      await yieldToUI()
    }
  }

  writeIndex(files, bytes, version)
  onProgress?.(1)
  return { files: files.length, bytes }
}

/** 在解開的安裝包裡找網站根目錄（讀不到 zip 清單時的後備）。 */
function findWebRoot(dir: string): string | null {
  const hits: string[] = FileManager.readDirectorySync(dir, true)
    .filter((rel: string) => rel.endsWith("index.html"))
    .map((rel: string) => `${dir}/${rel}`)
  if (hits.length === 0) return null

  const scored = hits.map((path: string) => {
    const root: string = path.slice(0, path.length - "/index.html".length)
    const name: string = root.slice(root.lastIndexOf("/") + 1)
    return { root, rank: name === "public" || name === "dist" || name === "www" ? 0 : 1, depth: root.split("/").length }
  })
  scored.sort((a, b) => a.rank - b.rank || a.depth - b.depth)
  return scored[0].root
}
