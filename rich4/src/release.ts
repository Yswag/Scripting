/**
 * 從 GitHub Releases 找最新的 ipa，**不用 api.github.com**（未驗證的 API 每小時只有 60 次）。
 *
 * 兩步都是普通網頁：
 *   1. `releases.atom`（RSS）→ 最新版號
 *   2. `releases/expanded_assets/<tag>`（首頁那塊資產清單的 HTML 片段）→ 真實檔名
 */

import { fetch } from "scripting"

const REPO: string = "iam567/rich4-renew-app"
const BASE: string = `https://github.com/${REPO}`

export interface ReleaseAsset {
  version: string
  name: string
  url: string
}

async function getText(url: string): Promise<string> {
  let response
  try {
    response = await fetch(url)
  } catch {
    throw new Error("連不上 GitHub，檢查網路後再試")
  }
  if (!response.ok) throw new Error(`GitHub 回應 ${response.status}，稍後再試`)
  return await response.text()
}

export async function latestIpa(): Promise<ReleaseAsset> {
  const feed: string = await getText(`${BASE}/releases.atom`)
  const version: string | null = readLatestTag(feed)
  if (version === null) throw new Error("讀不到最新版本，稍後再試")

  let name: string | null = null
  try {
    name = readIpaName(await getText(`${BASE}/releases/expanded_assets/${version}`))
  } catch { /* 拿不到清單就靠檔名慣例 */ }

  const fileName: string = name ?? `rich4-${version.replace(/^v/, "")}-unsigned.ipa`
  return { version, name: fileName, url: `${BASE}/releases/download/${version}/${fileName}` }
}

/** atom feed 的第一個 entry 就是最新版。 */
function readLatestTag(feed: string): string | null {
  const match: RegExpMatchArray | null = feed.match(/releases\/tag\/([^"<]+)/)
  return match === null ? null : match[1]
}

/** 資產清單裡找 ipa 的連結，回傳檔名。 */
function readIpaName(html: string): string | null {
  const match: RegExpMatchArray | null = html.match(/releases\/download\/[^"]*?([^"/]+-unsigned\.ipa)/)
  return match === null ? null : match[1]
}
