/**
 * 清掉遊戲的存檔。一共有三份，缺一份都會讓它「復活」：
 *
 *   1. iCloud 快照（`iCloud/rich4/saves/v1/`）＋上傳索引
 *   2. 本機備份（`Documents/rich4/saves/latest.json`）—— 開場會被當種子還原
 *   3. WebView 在 `http://127.0.0.1:47800` 的 IndexedDB 與 localStorage
 *
 * 第 3 項不在檔案系統裡，只能開一個同 origin 的空頁面讓 WebKit 自己刪。
 */
import { startHost, stopHost } from "./host"
import { saveFile } from "./paths"
import { wipeCloud } from "./sync"

export async function wipeSaves(): Promise<boolean> {
  const base: string = startHost()
  const view = new WebViewController()
  try {
    await view.loadHTML("<html></html>", base)
    const done: boolean = await view.evaluateJavaScript<boolean>(`
      try { localStorage.clear() } catch (e) {}
      return new Promise(function (resolve) {
        var req = indexedDB.deleteDatabase("rich4")
        req.onsuccess = function () { resolve(true) }
        req.onerror = function () { resolve(false) }
        req.onblocked = function () { resolve(false) }
      })
    `)
    if (done !== true) return false

    // 網頁那邊真的清掉了才動另外兩份，不然會清一半。
    wipeCloud()
    try { if (FileManager.existsSync(saveFile)) FileManager.removeSync(saveFile) } catch { /* 留著也無損 */ }
    return true
  } finally {
    try { view.dispose() } catch { /* 已經釋放 */ }
    stopHost()
  }
}
