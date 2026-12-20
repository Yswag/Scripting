/**
 * 多裝置存檔同步（iCloud Drive）。
 *
 * 存檔本體在 WebView 的 IndexedDB，跨裝置碰不到，所以同步的是「一個槽位一份快照」：
 *
 *   iCloud/rich4/saves/v1/slot-<槽位>-<savedAt>.json
 *
 * 檔名帶 savedAt（內容也有一份），append-only —— iCloud 不會產生衝突副本。
 * 合併規則就是「每個槽位取 savedAt 最大的那份」，不需要時鐘同步。
 */

const FOLDER: string = "rich4/saves/v1"
const KEEP_PER_SLOT: number = 3

const KEY_ENABLED: string = "rich4.sync"
const KEY_DEVICE: string = "rich4.device"
const KEY_UPLOADED: string = "rich4.uploaded"

export interface CloudSlot {
  slot: number
  savedAt: number
  save: unknown
}

interface StoreShape {
  keys: number[]
  values: Array<{ savedAt?: number } | null>
}

interface DumpShape {
  rich4?: { saves?: StoreShape }
}

export function syncEnabled(): boolean {
  return Storage.get<boolean>(KEY_ENABLED) === true
}

export function setSyncEnabled(enabled: boolean): void {
  Storage.set(KEY_ENABLED, enabled)
}

/** iCloud 開著 + 同步開關打開才做事；其他情況全部靜默跳過。 */
export function syncReady(): boolean {
  return syncEnabled() && FileManager.isiCloudEnabled
}

function rootDir(): string | null {
  try {
    return `${FileManager.iCloudDocumentsDirectory}/${FOLDER}`
  } catch {
    return null
  }
}

function deviceId(): string {
  const saved: string | null = Storage.get<string>(KEY_DEVICE)
  if (typeof saved === "string" && saved !== "") return saved
  const id: string = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  Storage.set(KEY_DEVICE, id)
  return id
}

function readUploaded(): Record<string, number> {
  const raw: unknown = Storage.get<Record<string, number>>(KEY_UPLOADED)
  return raw !== null && typeof raw === "object" ? (raw as Record<string, number>) : {}
}

function writeUploaded(index: Record<string, number>): void {
  Storage.set(KEY_UPLOADED, index)
}

/** 把整份 dump 裡「比上次上傳新」的槽位寫上雲端；每個槽位只留最新的幾份。 */
export async function syncPush(dumpJson: string): Promise<void> {
  if (!syncReady()) return
  const dir: string | null = rootDir()
  if (dir === null) return

  let dump: DumpShape
  try { dump = JSON.parse(dumpJson) as DumpShape } catch { return }
  const store: StoreShape | undefined = dump.rich4?.saves
  if (store === undefined) return

  try { FileManager.createDirectorySync(dir, true) } catch { return }

  const uploaded: Record<string, number> = readUploaded()
  let changed: boolean = false

  for (let i = 0; i < store.keys.length; i++) {
    const slot: number = store.keys[i]
    const save = store.values[i]
    const savedAt: number = save !== null && typeof save?.savedAt === "number" ? save.savedAt : 0
    if (savedAt <= 0 || savedAt <= (uploaded[String(slot)] ?? 0)) continue
    const name: string = `slot-${slot}-${savedAt}.json`
    const body: string = JSON.stringify({ app: "rich4-sync", v: 1, slot, savedAt, device: deviceId(), save })
    try {
      FileManager.writeAsStringSync(`${dir}/${name}`, body)
      uploaded[String(slot)] = savedAt
      changed = true
      prune(dir, slot)
    } catch { /* 單一槽位失敗不影響其他 */ }
  }

  if (changed) writeUploaded(uploaded)
}

/** 「連存檔一起刪」：雲端快照與上傳索引一并清掉，否則下次開場又會被拉回來。 */
export function wipeCloud(): void {
  const dir: string | null = rootDir()
  if (dir !== null) {
    try { if (FileManager.existsSync(dir)) FileManager.removeSync(dir) } catch { /* iCloud 不一定刪得掉 */ }
  }
  try { Storage.set(KEY_UPLOADED, {}) } catch { /* 沒有就算了 */ }
}

/** 每個槽位只留最新的 KEEP_PER_SLOT 份。 */
function prune(dir: string, slot: number): void {
  try {
    const mine: Array<{ name: string; at: number }> = []
    for (const name of FileManager.readDirectorySync(dir)) {
      const m: RegExpMatchArray | null = name.match(/^slot-(-?\d+)-(\d+)\.json$/)
      if (m !== null && Number(m[1]) === slot) mine.push({ name, at: Number(m[2]) })
    }
    mine.sort((a, b) => b.at - a.at)
    for (const extra of mine.slice(KEEP_PER_SLOT)) {
      try { FileManager.removeSync(`${dir}/${extra.name}`) } catch { /* 略過 */ }
    }
  } catch { /* 略過 */ }
}

/** 讀雲端每個槽位最新的那一份。佔位符會先下載，壞檔略過。 */
export async function syncPull(): Promise<CloudSlot[]> {
  if (!syncReady()) return []
  const dir: string | null = rootDir()
  if (dir === null) return []

  let names: string[] = []
  try { names = FileManager.readDirectorySync(dir) } catch { return [] }

  const newest: Record<number, CloudSlot> = {}
  for (const name of names) {
    if (!/^slot--?\d+-\d+\.json$/.test(name)) continue
    const path: string = `${dir}/${name}`
    try {
      if (FileManager.isFileStoredIniCloud(path) && !FileManager.isiCloudFileDownloaded(path)) {
        if (!(await FileManager.downloadFileFromiCloud(path))) continue
      }
      const raw: unknown = JSON.parse(FileManager.readAsStringSync(path))
      const entry = raw as { app?: string; slot?: number; savedAt?: number; save?: unknown }
      if (entry.app !== "rich4-sync" || typeof entry.slot !== "number" || typeof entry.savedAt !== "number") continue
      const current = newest[entry.slot]
      if (current === undefined || entry.savedAt > current.savedAt) {
        newest[entry.slot] = { slot: entry.slot, savedAt: entry.savedAt, save: entry.save }
      }
    } catch { /* 壞檔或下載失敗都略過 */ }
  }
  return Object.values(newest)
}

/** 雲端最新的覆蓋到本機 dump 上，做成注入頁面的種子（逐槽位比 savedAt）。 */
export function mergeSeed(localJson: string | null, cloud: CloudSlot[]): string {
  let dump: DumpShape = {}
  if (localJson !== null) {
    try { dump = JSON.parse(localJson) as DumpShape } catch { dump = {} }
  }
  if (dump.rich4 === undefined) dump.rich4 = {}
  if (dump.rich4.saves === undefined) dump.rich4.saves = { keys: [], values: [] }
  const store: StoreShape = dump.rich4.saves

  for (const entry of cloud) {
    const at: number = store.keys.indexOf(entry.slot)
    if (at === -1) {
      store.keys.push(entry.slot)
      store.values.push(entry.save as { savedAt?: number })
      continue
    }
    const current = store.values[at]
    const currentAt: number = current !== null && typeof current?.savedAt === "number" ? current.savedAt : 0
    if (entry.savedAt > currentAt) store.values[at] = entry.save as { savedAt?: number }
  }
  return JSON.stringify(dump)
}
