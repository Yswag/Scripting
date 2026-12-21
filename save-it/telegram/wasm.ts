import { readFileSync } from "node:fs"
import { SIMD_AVAILABLE, initSync } from "@mtcute/wasm"

let initialized = false

export function ensureWasm(): void {
  if (initialized) return
  const file = SIMD_AVAILABLE ? "mtcute-simd.wasm" : "mtcute.wasm"
  const path = `${FileManager.appGroupDocumentsDirectory}/.npm-global/node_modules/@mtcute/wasm/${file}`
  const buf = readFileSync(path)
  initSync(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
  initialized = true
}
