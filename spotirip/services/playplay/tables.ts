import { readPlayPlayAsset } from "./resources"

let cachedTables: Uint32Array | null = null

export function resetCipherTables(): void {
  cachedTables = null
}

export function loadCipherTables(): Uint32Array {
  if (cachedTables !== null) return cachedTables
  const bytes: Uint8Array = readPlayPlayAsset("cipher-tables.bin")
  const copy: Uint32Array = new Uint32Array(bytes.byteLength / 4)
  new Uint8Array(copy.buffer).set(bytes)
  cachedTables = copy
  return copy
}
