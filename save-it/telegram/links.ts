interface PostRef {
  messageId: number
  topicId?: number
  commentId?: number
  single?: boolean
}

export type ParsedTelegramLink =
  | ({ kind: "channelPost"; username: string } & PostRef)
  | ({ kind: "privatePost"; channelId: number } & PostRef)
  | { kind: "invite"; hash: string }
  | { kind: "peer"; username: string }

export function channelKey(parsed: ParsedTelegramLink | null): string | null {
  if (parsed?.kind === "channelPost") return "u:" + parsed.username.toLowerCase()
  if (parsed?.kind === "privatePost") return "c:" + parsed.channelId
  return null
}

export function postKey(parsed: ParsedTelegramLink | null): string | null {
  const channel = channelKey(parsed)
  if (!channel || (parsed?.kind !== "channelPost" && parsed?.kind !== "privatePost")) return null
  const comment = parsed.commentId ? `/comment/${parsed.commentId}` : ""
  const single = parsed.single ? "/single" : ""
  return `${channel}/${parsed.messageId}${comment}${single}`
}

const HOST_RE = /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\//i

function toPositiveInt(seg: string): number | null {
  if (!/^\d+$/.test(seg)) return null
  const n = Number(seg)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

function parseQuery(query: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const pair of query.split("&")) {
    if (!pair) continue
    const eq = pair.indexOf("=")
    out.set(eq < 0 ? pair : pair.slice(0, eq), eq < 0 ? "" : pair.slice(eq + 1))
  }
  return out
}

function postRef(nums: number[], query: Map<string, string>): PostRef | null {
  if (nums.length === 0) return null
  const ref: PostRef = { messageId: nums[nums.length - 1]! }
  if (nums.length > 1) ref.topicId = nums[nums.length - 2]!
  if (query.has("comment")) {
    const commentId = toPositiveInt(query.get("comment")!)
    if (commentId === null) return null
    ref.commentId = commentId
  }
  if (query.has("single")) ref.single = true
  return ref
}

export function parseTelegramLink(rawInput: string): ParsedTelegramLink | null {
  let input = rawInput.trim()
  if (!input) return null
  const hostMatch = input.match(HOST_RE)
  if (!hostMatch) return null
  input = input.slice(hostMatch[0].length).split("#")[0] ?? ""
  const queryAt = input.indexOf("?")
  const query = parseQuery(queryAt < 0 ? "" : input.slice(queryAt + 1))
  if (queryAt >= 0) input = input.slice(0, queryAt)

  const segments = input.split("/").filter((s) => s.length > 0)
  if (segments.length === 0) return null

  if (segments[0] === "s") segments.shift()
  if (segments.length === 0) return null

  if (segments[0] === "c") {
    const channelId = segments[1] ? toPositiveInt(segments[1]) : null
    if (channelId === null) return null
    const nums = segments.slice(2).map(toPositiveInt)
    if (nums.some((n) => n === null)) return null
    const ref = postRef(nums as number[], query)
    return ref ? { kind: "privatePost", channelId, ...ref } : null
  }

  if (segments[0]!.startsWith("+")) {
    const hash = segments[0]!.slice(1)
    return /^[A-Za-z0-9_-]+$/.test(hash) ? { kind: "invite", hash } : null
  }

  if (segments[0] === "joinchat") {
    const hash = segments[1]
    return hash && /^[A-Za-z0-9_-]+$/.test(hash) ? { kind: "invite", hash } : null
  }

  const username = segments[0]!
  if (!/^[A-Za-z][A-Za-z0-9_]{2,}$/.test(username)) return null
  const rest = segments.slice(1)
  if (rest.length === 0) return { kind: "peer", username }
  const nums = rest.map(toPositiveInt)
  if (nums.some((n) => n === null)) return null
  const ref = postRef(nums as number[], query)
  return ref ? { kind: "channelPost", username, ...ref } : null
}
