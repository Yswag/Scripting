const VALID_URL = new RegExp(
  "^https://(?:classical\\.)?music\\.apple\\.com" +
  "(?:" +
  "/(?<storefront>[a-z]{2})" +
  "/(?<type>artist|album|playlist|song|music-video|post|uploaded-video)" +
  "(?:/(?<slug>[^\\s/?#]+))?" +
  "/(?<id>[0-9]+|pl\\.[0-9a-z]{32}|pl\\.u-[a-zA-Z0-9]+)" +
  "|" +
  "(?:/(?<libraryStorefront>[a-z]{2}))?" +
  "/library" +
  "(?:/(?<libraryType>playlist|albums|songs|music-videos)" +
  "/(?<libraryId>[pli]\\.[a-zA-Z0-9]+))?" +
  ")" +
  "/?(?:\\?(?<query>[^#]*))?(?:#.*)?$",
)

const ISRC_INPUT = /^isrc:([A-Z]{2}[A-Z0-9]{3}[0-9]{7})$/i

export type InputKind = "song" | "album" | "playlist" | "artist" | "music-video" | "uploaded-video" | "library" | "isrc"

export interface ParsedInput {
  kind: InputKind
  id: string | null
  library: boolean
  storefront: string | null
}

const LIBRARY_KINDS: Record<string, InputKind> = {
  playlist: "playlist",
  albums: "album",
  songs: "song",
  "music-videos": "music-video",
}

export function parseInput(input: string): ParsedInput {
  const text = input.trim()
  if (text.toLowerCase().startsWith("isrc")) {
    const match = ISRC_INPUT.exec(text)
    if (match === null) throw new Error("Invalid ISRC input; use isrc: followed by a 12-character ISRC")
    return { kind: "isrc", id: match[1].toUpperCase(), library: false, storefront: null }
  }
  const match = VALID_URL.exec(text)
  const groups = match?.groups
  if (groups === undefined) throw new Error("Invalid or unsupported Apple Music URL")
  if (groups.type !== undefined) {
    const subIds = new URLSearchParams(groups.query ?? "").getAll("i")
    if (subIds.length > 0) {
      if (!/^[0-9]+$/.test(subIds[0])) throw new Error("Invalid Apple Music track ID in URL")
      return { kind: "song", id: subIds[0], library: false, storefront: groups.storefront }
    }
    const kind = groups.type === "post" ? "uploaded-video" : groups.type as InputKind
    return { kind, id: groups.id, library: false, storefront: groups.storefront }
  }
  if (groups.libraryType === undefined) return { kind: "library", id: null, library: true, storefront: groups.libraryStorefront ?? null }
  return { kind: LIBRARY_KINDS[groups.libraryType], id: groups.libraryId, library: true, storefront: groups.libraryStorefront ?? null }
}
