import { Path, Script } from "scripting"
import { sleep } from "../async"

const ASSET_DIRECTORY = Path.join(Script.directory, "assets", "anisette")
const BOOT_TIMEOUT_MS = 120_000

export interface AdiPage {
  call(name: string, args: unknown[]): Promise<any>
  callSync(name: string, args: unknown[]): Promise<any>
  stop(): void
}

function onMainThread(): boolean {
  const thread = (globalThis as any).Thread
  return thread === undefined || thread.isMainThread !== false
}

function decodeAnswer(name: string, value: unknown): any {
  const text = String(value)
  if (text.startsWith("ERR: ")) throw new Error(`adi: ${name}: ${text.slice(5)}`)
  return JSON.parse(text)
}

export async function openAdiPage(): Promise<AdiPage> {
  const pages = new HttpServer()
  const controller = new WebViewController()
  const stop = (): void => {
    try { pages.stop() } catch {}
    try { controller.dispose() } catch {}
  }
  try {
    pages.listenAddressIPv4 = "127.0.0.1"
    pages.registerFilesFromDirectory("/:file", ASSET_DIRECTORY)
    const pageError = pages.start({ port: 0, forceIPv4: true }) as string | null | undefined
    if (pageError) throw new Error(`adi: page server: ${String(pageError)}`)
    const port = pages.port
    if (port === null) throw new Error("adi: page server has no port")
    await controller.loadURL(`http://127.0.0.1:${port}/index.html`)
    const evaluate = (script: string): Promise<unknown> => {
      if (!onMainThread()) return Promise.reject(new Error("adi: the page may only be called from the main thread"))
      return controller.evaluateJavaScript<unknown>(script)
    }
    const encodedArgs = (args: unknown[]): string => JSON.stringify(JSON.stringify(args))
    return {
      async call(name: string, args: unknown[]): Promise<any> {
        const id = await evaluate(`return window.ani.run(${JSON.stringify(name)}, ${encodedArgs(args)})`)
        const deadline = Date.now() + BOOT_TIMEOUT_MS
        for (;;) {
          const value = await evaluate(`return window.ani.poll(${JSON.stringify(id)})`)
          if (typeof value === "string" && value !== "") return decodeAnswer(name, value)
          if (Date.now() > deadline) throw new Error(`adi: ${name}: no answer after ${BOOT_TIMEOUT_MS} ms`)
          await sleep(50)
        }
      },
      async callSync(name: string, args: unknown[]): Promise<any> {
        return decodeAnswer(name, await evaluate(`return window.ani.runSync(${JSON.stringify(name)}, ${encodedArgs(args)})`))
      },
      stop,
    }
  } catch (error) {
    stop()
    throw error
  }
}
