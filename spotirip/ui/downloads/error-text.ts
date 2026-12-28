const LINK_PREFIX: RegExp = /^https:\/\/open\.spotify\.com\/\S+: /
const STARTS_IN_CHINESE: RegExp = /^[\u4e00-\u9fff]/

const SUMMARIES: Array<[RegExp, string]> = [
  [/rate limiting this account|status 429/i, "Spotify 暫時限制下載，請稍後再試"],
  [/refused|status 403/i, "Spotify 拒絕提供這個項目"],
  [/does not offer|no supported/i, "沒有可用的音質"],
  [/timed? ?out|network|offline|internet|connection/i, "網路連線失敗"],
]

export function downloadErrorText(error: string): string {
  const message: string = error.replace(LINK_PREFIX, "")
  if (STARTS_IN_CHINESE.test(message)) return message
  return SUMMARIES.find(([pattern]: [RegExp, string]): boolean => pattern.test(message))?.[1] ?? "下載失敗"
}
