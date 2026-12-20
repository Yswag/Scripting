import { Script } from "scripting"

/** 遊戲資料一律放沙盒 Documents（Files app 看得到，不進 iCloud；資產 1 GB 以上）。 */
const documents: string = FileManager.documentsDirectory.replace(/\/$/, "")

export const dataRoot: string = `${documents}/rich4`
/** 解開後的網站根目錄，必須含 index.html。 */
export const wwwRoot: string = `${dataRoot}/www`
export const tmpRoot: string = `${dataRoot}/tmp`
/** 安裝時掃出的供檔清單（HttpServer 逐檔註冊用）。 */
export const sitemapFile: string = `${dataRoot}/sitemap.json`
/** 安裝摘要：檔案數、總位元組、版本號。 */
export const metaFile: string = `${dataRoot}/meta.json`
/** 存檔備份（WebView 的 IndexedDB 撈出來的 JSON）。 */
export const saveFile: string = `${dataRoot}/saves/latest.json`
/** 遊戲內「導出」的檔案（WKWebView 不能下載，由我們接回原生寫在這）。 */
export const exportsRoot: string = `${dataRoot}/exports`
/** 專案內建封面圖。 */
export const assetCover: string = `${Script.directory}/assets/cover.webp`
/** 進入遊戲時的啟動畫面（原版 LaunchScreen 的那張）。 */
export const assetSplash: string = `${Script.directory}/assets/splash.png`

