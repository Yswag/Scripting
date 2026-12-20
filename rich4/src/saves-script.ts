/**
 * 注入頁面的兩段腳本。
 *
 * 存檔：遊戲在網頁模式把存檔放 IndexedDB（`rich4` / store `saves`，out-of-line key = 槽位）。
 * IndexedDB 靠 origin 分隔，所以只要 host.ts 的連接埠固定，存檔本來就會活著。這段是保險：
 * 攔 put/add/delete/clear，把整包存檔 dump 回原生寫 JSON。開場有兩種還原：
 * 只有空庫才寫（本機備份），或逐槽位比 savedAt 只補較新的（iCloud 同步）。
 *
 * 注意：WebKit 沒有 `indexedDB.databases()`，只能指名資料庫；開庫時要拒絕 upgrade，
 * 否則會憑空建出一個空的 rich4 庫，讓遊戲自己的 onupgradeneeded 永遠不再執行。
 */

/** 接回原生的訊息通道名稱，game.tsx 也要用同一個字串。 */
export const CHANNEL: string = "rich4"

const BODY: string = `
(function () {
  var H = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.${CHANNEL}
  if (!H) return

  var SEED = __RICH4_SEED__
  var MERGE = __RICH4_MERGE__
  var DBS = ["rich4"]
  var SEEDED = "rich4.seeded"
  var dirty = false
  var dumping = false
  var timer = 0

  function post(msg) { try { H.postMessage(msg) } catch (e) {} }

  // WKWebView 沒有下載處理器：a[download] 的 blob 會直接掉進黑洞。
  // 接下來把 bytes 丟回原生寫檔（遊戲的「導出存檔」就是走這條）。
  function catchDownloads() {
    var click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      try {
        if (this.download && this.href && this.href.indexOf("blob:") === 0) {
          var name = this.download
          fetch(this.href).then(function (r) { return r.arrayBuffer() }).then(function (buf) {
            var bytes = new Uint8Array(buf)
            var s = ""
            for (var i = 0; i < bytes.length; i += 0x8000) {
              s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
            }
            post({ t: "file", name: name, data: btoa(s) })
          }, function () {})
          return
        }
      } catch (e) {}
      return click.apply(this, arguments)
    }
  }

  // 遊戲載完就通知原生把啟動畫面淡出；多等 300ms 讓 canvas 畫出第一幀。
  function signalReady() {
    setTimeout(function () { post({ t: "ready" }) }, 300)
  }
  if (document.readyState === "complete") signalReady()
  else window.addEventListener("load", signalReady)

  // 遊戲的「自動 / 橫屏 / 豎屏」存在 localStorage（0 / 1 / 2）。
  // 它自己用 Capacitor 的 ScreenOrientation 去鎖，網頁模式會拋錯，所以轉給原生套。
  var ORIENT = "rich4.orientation"
  function orientationMode() {
    try {
      var v = Number(localStorage.getItem(ORIENT) || "0")
      return v === 1 || v === 2 ? v : 0
    } catch (e) { return 0 }
  }
  function reportOrientation() { post({ t: "orientation", mode: orientationMode() }) }
  reportOrientation()
  try {
    var setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (k, v) {
      if (k === ORIENT) setTimeout(reportOrientation, 0)
      return setItem.apply(this, arguments)
    }
  } catch (e) {}

  function req(rq) {
    return new Promise(function (res, rej) {
      rq.onsuccess = function () { res(rq.result) }
      rq.onerror = function () { rej(rq.error) }
    })
  }

  // 開既有的庫；不存在就回 null，絕不建立
  function openExisting(name) {
    return new Promise(function (res) {
      var rq = indexedDB.open(name)
      var created = false
      rq.onupgradeneeded = function () { created = true; try { rq.transaction.abort() } catch (e) {} }
      rq.onsuccess = function () {
        if (created) { try { rq.result.close() } catch (e) {} res(null) }
        else res(rq.result)
      }
      rq.onerror = function () { res(null) }
      rq.onblocked = function () { res(null) }
      rq.onabort = function () { res(null) }
    })
  }

  async function snapshot() {
    var out = {}
    for (var i = 0; i < DBS.length; i++) {
      var db = await openExisting(DBS[i])
      if (!db) continue
      var entry = {}
      var stores = Array.prototype.slice.call(db.objectStoreNames)
      for (var j = 0; j < stores.length; j++) {
        var sn = stores[j]
        var st = db.transaction(sn, "readonly").objectStore(sn)
        var valuesP = req(st.getAll())
        var keysP = req(st.getAllKeys())
        entry[sn] = { keys: await keysP, values: await valuesP }
      }
      db.close()
      out[DBS[i]] = entry
    }
    return out
  }

  function hasAny(data) {
    for (var db in data) {
      for (var s in data[db]) {
        if (data[db][s].values && data[db][s].values.length) return true
      }
    }
    return false
  }

  function markDirty() {
    dirty = true
    clearTimeout(timer)
    timer = setTimeout(dump, 1500)
  }

  async function dump() {
    if (dumping) return
    dumping = true
    try {
      var data = await snapshot()
      if (!hasAny(data)) { dirty = false; return }
      var json = JSON.stringify(data)
      if (json.length > 4) { post({ t: "saves", json: json }); dirty = false }
    } catch (e) {
    } finally {
      dumping = false
      // 沒送出去或還有新寫入：等一下再跑，不要把變更留在 dirty 裡。
      if (dirty) setTimeout(dump, 300)
    }
  }

  // merge=false：只有資料庫是空的才寫入種子（本機備份還原）
  // merge=true：逐槽位比 savedAt，只寫「本機沒有」或「種子較新」的（iCloud 同步）
  async function restore(seed, merge) {
    var local = merge ? await snapshot() : null
    for (var name in seed) {
      var db = await openExisting(name)
      if (!db) continue
      var rec = seed[name]
      for (var sn in rec) {
        if (!db.objectStoreNames.contains(sn)) continue
        var known = local && local[name] && local[name][sn] ? local[name][sn] : { keys: [], values: [] }
        var tx = db.transaction(sn, "readwrite")
        var st = tx.objectStore(sn)
        var keys = rec[sn].keys || []
        var values = rec[sn].values || []
        for (var i = 0; i < values.length; i++) {
          if (merge) {
            var at = known.keys.indexOf(keys[i])
            var cur = at === -1 ? null : known.values[at]
            var curAt = cur && typeof cur.savedAt === "number" ? cur.savedAt : -1
            var newAt = values[i] && typeof values[i].savedAt === "number" ? values[i].savedAt : 0
            if (cur !== null && newAt <= curAt) continue
          }
          try {
            if (st.keyPath === null) st.put(values[i], keys[i])
            else st.put(values[i])
          } catch (e) {}
        }
      }
      db.close()
    }
    return true
  }

  function readSeed() {
    try { return SEED ? JSON.parse(SEED) : null } catch (e) { return null }
  }

  function boot() {
    catchDownloads()

    var seed = readSeed()
    var already = false
    try { already = localStorage.getItem(SEEDED) === "1" } catch (e) { already = true }

    if (seed && MERGE) {
      // 每次開場都合併一次：只寫比本機新的槽位
      setTimeout(function () { restore(seed, true) }, 2500)
    } else if (seed && !already) {
      var tries = 0
      var poll = setInterval(async function () {
        tries++
        var data = await snapshot()
        if (!hasAny(data)) {
          if (await restore(seed)) {
            try { localStorage.setItem(SEEDED, "1") } catch (e) {}
            clearInterval(poll)
          }
        } else {
          try { localStorage.setItem(SEEDED, "1") } catch (e) {}
          clearInterval(poll)
        }
        if (tries >= 30) clearInterval(poll)
      }, 1000)
    }

    ["put", "add", "delete", "clear"].forEach(function (m) {
      var orig = IDBObjectStore.prototype[m]
      if (!orig) return
      IDBObjectStore.prototype[m] = function () { markDirty(); return orig.apply(this, arguments) }
    })

    setInterval(function () { if (dirty) dump() }, 15000)
    window.addEventListener("pagehide", function () { if (dirty) dump() })
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden" && dirty) dump()
    })
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot)
  else boot()
})()
`

const SETTINGS_EXIT: string = `
(function () {
  function leave() {
    try { window.webkit.messageHandlers.${CHANNEL}.postMessage({ t: "exit" }) } catch (err) {}
  }

  // 設定面板的底部列（.sys-buttons）是遊戲自己畫的，直接拿它的樣式多一顆按鈕。
  function add(bar) {
    if (bar.querySelector("[data-rich4-exit]")) return
    var b = document.createElement("button")
    b.className = "candy ghost"
    b.setAttribute("data-rich4-exit", "1")
    b.textContent = "退出"
    b.addEventListener("click", function (e) { e.stopPropagation(); leave() })
    bar.appendChild(b)
  }

  function scan() {
    var bars = document.querySelectorAll(".sys-buttons")
    for (var i = 0; i < bars.length; i++) add(bars[i])
  }

  // 設定面板每次開啟都重建，所以用 observer 補回去（遊戲 DOM 很活，掃描要節流）。
  var pending = false
  function schedule() {
    if (pending) return
    pending = true
    setTimeout(function () { pending = false; scan() }, 50)
  }

  function start() {
    scan()
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true })
  }

  if (document.body) start()
  else document.addEventListener("DOMContentLoaded", start)
})()
`

export function bootScript(seedJson: string | null, merge: boolean = false): string {
  return BODY
    .replace("__RICH4_SEED__", seedJson === null ? "null" : JSON.stringify(seedJson))
    .replace("__RICH4_MERGE__", merge ? "true" : "false")
}

export function settingsExitScript(): string {
  return SETTINGS_EXIT
}
