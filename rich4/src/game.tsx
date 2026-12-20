import { VStack, WebView, Image, Navigation, useEffect, useState } from "scripting"
import { CHANNEL, bootScript, settingsExitScript } from "./saves-script"
import { assetSplash, exportsRoot, saveFile, tmpRoot } from "./paths"
import { mergeSeed, syncPull, syncPush, syncReady } from "./sync"

let controller: WebViewController | null = null

/** 一定要在 render 期間就拿到 controller：等到 useEffect 才建立的話，第一次 render 傳給
 *  `<WebView>` 的是 null，而且沒有 state 變化讓它重畫，畫面就永遠是黑的。 */
function acquire(): WebViewController {
  if (controller === null) controller = new WebViewController()
  return controller
}

function delay(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

function readSeed(): string | null {
  try {
    return FileManager.existsSync(saveFile) ? FileManager.readAsStringSync(saveFile) : null
  } catch {
    return null
  }
}

function writeSeed(json: string): void {
  try {
    FileManager.createDirectorySync(saveFile.slice(0, saveFile.lastIndexOf("/")), true)
    FileManager.writeAsStringSync(saveFile, json)
  } catch { /* 備份失敗不影響遊戲本身 */ }
}

/** 把遊戲用 `<a download>` 給的 bytes 寫到指定目錄；回傳寫到哪，失敗回 null。 */
function writeExport(dir: string, name: string, base64: string): string | null {
  try {
    const data: Data | null = Data.fromBase64String(base64)
    if (data === null) return null
    FileManager.createDirectorySync(dir, true)
    const safe: string = name.replace(/[/\\:]/g, "_") || `export-${Date.now()}`
    const path: string = `${dir}/${safe}`
    FileManager.writeAsDataSync(path, data)
    return path
  } catch {
    return null
  }
}

/** 遊戲的「自動 / 橫屏 / 豎屏」→ 支援的方向。自動就全開，由系統的旋轉鎖決定實際上哪邊。 */
function applyOrientation(mode: number): void {
  const next: Device.InterfaceOrientation[] = mode === 1
    ? ["landscape"]
    : mode === 2 ? ["portrait"] : ["allButUpsideDown"]
  try { Device.supportedInterfaceOrientations = next } catch { /* iPad 不支援，忽略 */ }
}

/** 收尾順序照實測：還在 postMessage 的頁面直接 dispose 會閃退整個 App。 */
async function teardown(view: WebViewController): Promise<void> {
  // 先清掉：這之後再進遊戲才不會拿到正在拆的那個。
  if (controller === view) controller = null
  try { await view.stopLoading() } catch { /* 已經停了 */ }
  try { await view.loadHTML("<html></html>", "about:blank") } catch { /* 已經走了 */ }
  // 換頁會觸發 pagehide → dump，postMessage 是非同步的，等它送完再拆 handler。
  await delay(300)
  try { await view.removeScriptMessageHandler(CHANNEL) } catch { /* 沒註冊過 */ }
  try { view.dispose() } catch { /* 已經釋放 */ }
}

export function GameView({ url }: { url: string }) {
  const view = acquire()
  const dismiss = Navigation.useDismiss()
  const [toastOn, setToastOn] = useState<boolean>(false)
  const [toastText, setToastText] = useState<string>("")
  /** 遊戲第一次畫出來之前蓋著啟動圖；見 render。 */
  const [booting, setBooting] = useState<boolean>(true)

  useEffect(() => {
    let closed: boolean = false

    // 方向不預先鎖：等頁面把遊戲自己的設定（自動 / 橫屏 / 豎屏）回報上來再套。
    const before = Device.supportedInterfaceOrientations

    void (async () => {
      await view.addScriptMessageHandler(CHANNEL, (message: { t?: string; name?: string; json?: string; data?: string; mode?: number }) => {
        if (message?.t === "orientation" && typeof message.mode === "number") applyOrientation(message.mode)
        if (message?.t === "ready") setBooting(false)

        if (message?.t === "saves" && typeof message.json === "string" && message.json.length > 2) {
          writeSeed(message.json)
          void syncPush(message.json)
        }
        if (message?.t === "exit") {
          dismiss()
          return
        }
        if (message?.t === "file" && typeof message.name === "string" && typeof message.data === "string") {
          const name: string = message.name
          const data: string = message.data
          // PNG 的 base64 一定以 89 50 4E 47 開頭（iVBORw0KGgo），所以不只靠檔名。
          const picture: boolean = data.startsWith("iVBORw0KGgo") || /\.(png|jpe?g)$/i.test(name)
          void (async (): Promise<void> => {
            const staged: string | null = writeExport(`${tmpRoot}/share`, name, data)
            if (staged === null) {
              setToastText("導出失敗，檔案寫不進去")
              setToastOn(true)
              return
            }
            let done: boolean = false
            if (picture) {
              try { done = await Photos.savePhoto(staged, { shouldMoveFile: false }) } catch { done = false }
            } else {
              try { await ShareSheet.present([staged]); done = true } catch { done = false }
            }
            try { FileManager.removeSync(staged) } catch { /* 已不在 */ }
            // 成功時遊戲自己會提示，這裡不出聲；只有掉到 exports 才講。
            if (done) return
            const path: string | null = writeExport(exportsRoot, name, data)
            setToastText(path === null ? "導出失敗，檔案寫不進去" : `已存到「檔案」→ rich4/exports/${name}`)
            setToastOn(true)
          })()
        }
      })
      await view.addUserScript({ source: settingsExitScript(), injectionTime: "documentEnd", forMainFrameOnly: true })

      // 種子：本機備份 + 雲端每個槽位的最新一份（有的話就逐槽位合併）
      const local: string | null = readSeed()
      let seed: string | null = local
      let merge: boolean = false
      if (syncReady()) {
        try {
          const cloud = await syncPull()
          if (cloud.length > 0) {
            seed = mergeSeed(local, cloud)
            merge = true
          }
        } catch { /* 離線或 iCloud 出問題就用本機的 */ }
      }
      await view.addUserScript({ source: bootScript(seed, merge), injectionTime: "documentStart", forMainFrameOnly: true })

      // 掛上畫面才載入（沒掛的 WebView 是 0×0）；但別無限等，等不到就照樣載入。
      for (let i = 0; i < 60 && !view.isAttached; i++) await delay(50)
      if (closed) return
      try { await view.loadURL(url) } catch { /* 已經在收尾了 */ }
    })().catch((error) => {
      // 任何一步拋錯都不能停在全黑：那時退出鍵也還沒注入。
      setToastText(`遊戲沒能啟動：${error instanceof Error ? error.message : String(error)}`)
      setToastOn(true)
      setBooting(false)
    })

    // 保險：真的畫不出來也要收掉，不能一直蓋著。
    const cap: number = setTimeout(() => setBooting(false), 8000)

    return () => {
      closed = true
      clearTimeout(cap)
      try { Device.supportedInterfaceOrientations = before } catch { /* 還原失敗就算了 */ }
      void teardown(view)
    }
  }, [])

  return (
    <VStack
      ignoresSafeArea
      statusBarHidden
      toast={{
        isPresented: toastOn,
        onChanged: setToastOn,
        message: toastText,
        position: "bottom",
        duration: 4,
      }}
    >
      <WebView
        controller={view}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        overlay={
          <VStack
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            background="black"
            clipped
            opacity={booting ? 1 : 0}
            allowsHitTesting={booting}
            animation={{ animation: Animation.easeOut(0.45), value: booting }}
          >
            <Image
              filePath={assetSplash}
              resizable
              aspectRatio={{ contentMode: "fill" }}
              frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            />
          </VStack>
        }
      />
    </VStack>
  )
}
