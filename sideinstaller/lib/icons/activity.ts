import { fetch } from "scripting"
import { sha256, toHex, utf8 } from "../util"
import { iconDirectory } from "./store"

const THUMBNAIL_PX = 96

function fm(): any {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new Error("this build has no file access")
  return manager
}

function thumbnailPath(source: string, directory: string): string {
  return `${directory}/activity/${toHex(sha256(utf8(source)))}.png`
}

export function activityIcon(source: string, directory = iconDirectory()): string | null {
  const path = thumbnailPath(source, directory)
  try {
    return fm().existsSync(path) === true ? path : null
  } catch {
    return null
  }
}

async function loadImage(source: string): Promise<UIImage | null> {
  if (!/^https?:\/\//i.test(source)) return UIImage.fromFile(source)
  const response: any = await fetch(source, { timeout: 15, debugLabel: "icon" })
  if (response.status !== 200) return null
  const bytes = new Uint8Array(await response.arrayBuffer())
  const data = bytes.length === 0 ? null : Data.fromUint8Array(bytes)
  return data === null ? null : UIImage.fromData(data)
}

const pending = new Map<string, Promise<string | null>>()

export function prepareActivityIcon(source: string, directory = iconDirectory()): Promise<string | null> {
  const existing = activityIcon(source, directory)
  if (existing !== null) return Promise.resolve(existing)
  const running = pending.get(source)
  if (running !== undefined) return running
  const job = (async (): Promise<string | null> => {
    try {
      const image = await loadImage(source)
      const thumbnail = image?.preparingThumbnail({ width: THUMBNAIL_PX, height: THUMBNAIL_PX }) ?? null
      const png = thumbnail?.toPNGData() ?? null
      if (png === null) return null
      const path = thumbnailPath(source, directory)
      const folder = path.slice(0, path.lastIndexOf("/"))
      if (!fm().existsSync(folder)) fm().createDirectorySync(folder, true)
      fm().writeAsDataSync(path, png)
      return path
    } catch {
      return null
    } finally {
      pending.delete(source)
    }
  })()
  pending.set(source, job)
  return job
}
