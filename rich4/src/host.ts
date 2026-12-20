import { Script } from "scripting"
import { hasIndex, isInstalled, readSitemap } from "./install"
import { wwwRoot } from "./paths"

/**
 * 只能用 47800。遊戲的存檔在 IndexedDB，而 IndexedDB 以 origin（host:port）分隔，
 * 換一個 port 就等於換一個空白存檔——寧可報錯也不要骨悄換掉。
 */
const PORT: number = 47800

let server: HttpServer | null = null
let baseURL: string | null = null

export function startHost(): string {
  if (baseURL !== null) return baseURL
  if (!Script.hasFullAccess()) throw new Error("需要 Scripting Pro：本機 HTTP 伺服器是 Pro 功能")
  if (!isInstalled()) throw new Error("還沒安裝遊戲檔案")
  if (!hasIndex()) throw new Error("檔案索引不見了，請重新安裝")

  // 路由不支援跨段萬用字元（/:file 只吃一段），所以逐檔註冊；實測 2000 條約 4 ms。
  const files: string[] | null = readSitemap()
  if (files === null) throw new Error("索引讀不出來，請重新安裝")

  const routes: Array<{ path: string; file: string }> = files.map((rel: string) => ({
    path: `/${rel}`,
    file: `${wwwRoot}/${rel}`,
  }))
  routes.push({ path: "/", file: `${wwwRoot}/index.html` })

  const candidate = new HttpServer()
  for (const route of routes) candidate.registerFile(route.path, route.file)
  const error: string | null = candidate.start({ port: PORT, forceIPv4: true })
  if (error) {
    candidate.stop()
    throw new Error(`連接埠 ${PORT} 被占用（另一個 rich4 還開著？）。存檔綁在這個 port 上，換 port 會看不到存檔，所以不自動換。`)
  }
  server = candidate
  baseURL = `http://127.0.0.1:${PORT}/`
  return baseURL
}

export function stopHost(): void {
  try { server?.stop() } catch { /* 已經停了 */ }
  server = null
  baseURL = null
}
