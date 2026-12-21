export type SaveMode = "forward" | "reference" | "reupload"

const KEY = "telegram.saveMode"

function parseMode(value: unknown): SaveMode {
  return value === "reference" || value === "reupload" ? value : "forward"
}

export function loadSaveMode(): SaveMode {
  try {
    return parseMode(Storage.get<string>(KEY))
  } catch {
    return "forward"
  }
}

export function storeSaveMode(mode: SaveMode): void {
  try {
    if (mode === "forward") Storage.remove(KEY)
    else Storage.set(KEY, mode)
  } catch {}
}
