import { Script } from "scripting"
import { libraryDirectory } from "../ui/store"
import { decryptIPA, type DecryptResult } from "./ipa"

const QUIT_DELAY = 300

export interface DecryptJob {
  ipa: string
  output: string
}

export interface ServiceOptions {
  canQuit: () => boolean
  openDetails: (ipa: string) => Promise<boolean>
  presentDecrypt: (job: DecryptJob) => Promise<DecryptResult>
}

function stringField(message: Record<string, unknown>, key: string): string | undefined {
  const value = message[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== "string" || value.trim().length === 0) throw new Error(`${key} must be a non-empty string`)
  return value
}

function defaultOutput(ipa: string): string {
  const stem = ipa.slice(ipa.lastIndexOf("/") + 1).replace(/\.ipa$/i, "")
  return `${libraryDirectory()}/${stem}-decrypted.ipa`
}

function status() {
  return {
    ready: typeof Python !== "undefined",
    launch: Script.invocation.source,
    python: typeof Python,
    shell: typeof Shell,
  }
}

function booleanField(message: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = message[key]
  if (value === undefined || value === null) return fallback
  if (typeof value !== "boolean") throw new Error(`${key} must be a boolean`)
  return value
}

async function decrypt(message: Record<string, unknown>, options: ServiceOptions) {
  const ipa = stringField(message, "ipa")
  if (!ipa) throw new Error("ipa is required")
  if (!FileManager.existsSync(ipa)) throw new Error(`IPA not found: ${ipa}`)
  const output = stringField(message, "output") ?? defaultOutput(ipa)
  if (output === ipa) throw new Error("output must differ from ipa")
  const ui = booleanField(message, "ui", true)
  if (typeof Python === "undefined") throw new Error(`Python is unavailable (launch: ${Script.invocation.source})`)
  await FileManager.createDirectory(output.slice(0, output.lastIndexOf("/")), true)
  const result = ui ? await options.presentDecrypt({ ipa, output }) : await decryptIPA({ ipaPath: ipa, outputPath: output })
  return {
    ipa: result.ipaPath,
    decrypted: result.decrypted,
    plain: result.plain,
    failed: result.failed,
    seconds: result.seconds,
  }
}

function quit(options: ServiceOptions) {
  const allowed = options.canQuit()
  if (allowed) setTimeout(() => Script.exit(), QUIT_DELAY)
  return { quit: allowed }
}

export function serveDecrypt(options: ServiceOptions): string {
  return ScriptSession.serve(async message => {
    if (!message || typeof message !== "object" || Array.isArray(message)) throw new Error("message must be an object")
    const body = message as Record<string, unknown>
    if (body.command === "status") return status()
    if (body.command === "open") {
      const ipa = stringField(body, "ipa")
      if (!ipa || !/\.ipa$/i.test(ipa) || !FileManager.isFileSync(ipa)) {
        return { opened: false }
      }
      return { opened: await options.openDetails(ipa) }
    }
    if (body.command === "decrypt") return decrypt(body, options)
    if (body.command === "quit") return quit(options)
    throw new Error(`Unknown command: ${String(body.command)}`)
  })
}
