import type { AbortSignal } from "scripting"
import { fetchBytes } from "../http"
import type { Mp4Cover } from "../mp4"
import type { PlistValue } from "../plist"

const COVER_SIZE = 1200

function collectArtworkUrls(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    if (value.startsWith("https://") && /\.(jpg|jpeg|png)/.test(value)) out.push(value)
  } else if (Array.isArray(value)) {
    for (const item of value) collectArtworkUrls(item, out)
  } else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value as Record<string, unknown>)) collectArtworkUrls(item, out)
  }
}

function artworkDimension(url: string): number {
  const match = /(\d+)x(\d+)/.exec(url)
  if (match === null) return 0
  return Number(match[1]) * Number(match[2])
}

async function fetchImage(url: string, signal?: AbortSignal): Promise<Mp4Cover> {
  const data = await fetchBytes(url, { signal })
  const isJpeg = data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
  const isPng = data.length > 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47
  if (!isJpeg && !isPng) throw new Error("download: cover is neither JPEG nor PNG")
  return { format: isPng ? "png" : "jpeg", data }
}

export async function coverFromPlayback(song: { [key: string]: PlistValue }, signal?: AbortSignal): Promise<Mp4Cover | undefined> {
  let source: unknown = song["artwork-urls"]
  if (typeof source === "string") {
    try { source = JSON.parse(source) } catch { source = null }
  }
  const urls: string[] = []
  collectArtworkUrls(source, urls)
  if (urls.length === 0) return undefined
  let best = urls[0]
  for (const url of urls) if (artworkDimension(url) > artworkDimension(best)) best = url
  return fetchImage(best.replace(/\/\d+x\d+bb\.(jpg|png)$/, `/${COVER_SIZE}x${COVER_SIZE}bb.$1`), signal)
}

export async function coverFromTemplate(template: string | null, signal?: AbortSignal): Promise<Mp4Cover | undefined> {
  if (template === null || !template.startsWith("https://")) return undefined
  const url = template
    .replace(/(\{w\}x\{h\}[^/?]*?)\.(?:jpg|jpeg|png|webp)(?=[?#]|$)/i, "$1.jpg")
    .replace("{w}", String(COVER_SIZE))
    .replace("{h}", String(COVER_SIZE))
    .replace("{f}", "jpg")
  return fetchImage(url, signal)
}
