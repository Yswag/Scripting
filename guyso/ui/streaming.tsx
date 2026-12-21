// 串流平台：長按選單、App 圖示、開啟動作。榜單 entry 沒有 group，點下去才抓歌曲頁補 id 與長度。

import {
  Button,
  Divider,
  Group,
  HStack,
  Menu,
  ProgressView,
  RoundedRectangle,
  Text,
  VStack,
  ZStack,
  fetch,
  useEffect,
  useState,
} from "scripting"
import type { Hex } from "./theme"
import type { Song } from "../model/types"
import {
  decodeYoutubeHex,
  openInSpotify,
  openInYouTube,
  searchInAppleMusic,
  searchInSpotify,
  searchInYouTube,
} from "../model/song"
import { appleMusicUrl } from "../data/appleMusic"
import { guyso } from "../data/guyso"
import type { Guyso } from "../data/guyso"
import { CachedImage } from "./imageStore"

export type Service = "spotify" | "appleMusic" | "youtube"

export const services: { id: Service; name: string; appId: number }[] = [
  { id: "spotify", name: "Spotify", appId: 324684580 },
  { id: "appleMusic", name: "Apple Music", appId: 1108187390 },
  { id: "youtube", name: "YouTube", appId: 544007664 },
]

export function StreamingMenuItems({ song }: { song: Song }) {
  return (
    <Group>
      {services.map(service => (
        <Button
          key={service.id}
          title={`在 ${service.name} 開啟`}
          action={() => {
            void openOn(service.id, song)
          }}
        />
      ))}
      <Divider />
      <Menu title="搜尋" systemImage="magnifyingglass">
        {services.map(service => (
          <Button
            key={service.id}
            title={service.name}
            action={() => {
              void searchOn(service.id, song)
            }}
          />
        ))}
      </Menu>
    </Group>
  )
}

/** 歌曲詳細頁的三格：App 圖示在上、名稱在下，底色是歌曲 accent 的淡層。 */
export function ServiceButtons({
  song,
  tint,
  width,
  source = guyso,
}: {
  song: Song
  tint: Hex
  width: number
  source?: Guyso
}) {
  const [busy, setBusy] = useState<Service | null>(null)
  const gap = 10
  const tileWidth = (width - gap * 2) / 3

  async function open(service: Service): Promise<void> {
    if (busy) return
    setBusy(service)
    try {
      await openOn(service, song, source)
    } finally {
      setBusy(null)
    }
  }

  return (
    <HStack spacing={gap} frame={{ width }}>
      {services.map(service => (
        <Button
          key={service.id}
          buttonStyle="plain"
          action={() => {
            void open(service.id)
          }}
        >
          <VStack
            spacing={8}
            frame={{ width: tileWidth, height: 92 }}
            background={
              <RoundedRectangle
                cornerRadius={20}
                style="continuous"
                fill={{ color: tint, opacity: 0.14 }}
              />
            }
            contentShape={{ type: "rect", cornerRadius: 20, style: "continuous" }}
          >
            <ZStack frame={{ width: 40, height: 40 }}>
              <VStack opacity={busy === service.id ? 0.35 : 1}>
                <ServiceIcon service={service.id} size={40} />
              </VStack>
              {busy === service.id ? <ProgressView /> : null}
            </ZStack>
            <Text font="footnote" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>
              {service.name}
            </Text>
          </VStack>
        </Button>
      ))}
    </HStack>
  )
}

/** 有 id 直接開那首歌；沒有就退回該平台的搜尋頁。 */
export async function openOn(service: Service, song: Song, source: Guyso = guyso): Promise<void> {
  if (service === "spotify") {
    const spotifyTrackId = song.spotifyTrackId ?? (await detailOf(song, source)).spotifyTrackId
    await openInSpotify(spotifyTrackId ? { ...song, spotifyTrackId } : song)
    return
  }
  if (service === "youtube") {
    const youtubeVideoId = song.youtubeVideoId ?? (await detailOf(song, source)).youtubeVideoId
    await openInYouTube(youtubeVideoId ? { ...song, youtubeVideoId } : song)
    return
  }
  // 比對要用長度，榜單 entry 不一定有。
  const full = song.durationSec != null ? song : await detailOf(song, source)
  const url = await appleMusicUrl(full).catch(() => null)
  if (url) await Safari.openURL(url)
  else await searchInAppleMusic(song)
}

export async function searchOn(service: Service, song: Song): Promise<void> {
  if (service === "spotify") await searchInSpotify(song)
  else if (service === "youtube") await searchInYouTube(song)
  else await searchInAppleMusic(song)
}

/** 歌曲頁的版本；舊快取沒有 youtubeVideoId 時從 group 補。抓不到就用原本的歌。 */
async function detailOf(song: Song, source: Guyso): Promise<Song> {
  try {
    const { value } = await source.getSong(song.platform, song.id)
    const youtubeVideoId = value.song.youtubeVideoId ?? decodeYoutubeHex(value.group?.youtube)
    return { ...song, ...value.song, ...(youtubeVideoId ? { youtubeVideoId } : {}) }
  } catch {
    return song
  }
}

// App Store 的 App 圖示：一次查三個，網址存進 Storage。
const ICON_KEY = "service-icons:v1"
const ICON_TTL = 7 * 24 * 60 * 60 * 1000
type IconCache = { at: number; urls: Partial<Record<Service, string>> }
let iconRequest: Promise<IconCache | null> | null = null

function storedIcons(): IconCache | null {
  return Storage.get<IconCache>(ICON_KEY) ?? null
}

function fetchIcons(): Promise<IconCache | null> {
  iconRequest ??= (async () => {
    try {
      const ids = services.map(service => service.appId).join(",")
      const response = await fetch(`https://itunes.apple.com/lookup?id=${ids}&country=tw`)
      const json: { results?: { trackId: number; artworkUrl512?: string }[] } = await response.json()
      const urls: Partial<Record<Service, string>> = {}
      for (const result of json.results ?? []) {
        const service = services.find(item => item.appId === result.trackId)
        if (service && result.artworkUrl512) urls[service.id] = result.artworkUrl512
      }
      const next: IconCache = { at: Date.now(), urls }
      Storage.set<IconCache>(ICON_KEY, next)
      return next
    } catch {
      return null
    }
  })()
  return iconRequest
}

function iconAt(url: string, points: number): string {
  const pixels = Math.round(points * 3)
  return url.replace(/\/\d+x\d+bb\.(jpg|png)$/, `/${pixels}x${pixels}bb.png`)
}

/** App 圖示：iOS 的連續曲率圓角，載入前用 tertiarySystemFill 佔位。 */
export function ServiceIcon({ service, size }: { service: Service; size: number }) {
  const [url, setUrl] = useState<string | undefined>(() => storedIcons()?.urls[service])

  useEffect(() => {
    const cached = storedIcons()
    if (cached?.urls[service] && Date.now() - cached.at < ICON_TTL) return
    let alive = true
    void fetchIcons().then(next => {
      const fresh = next?.urls[service]
      if (alive && fresh) setUrl(fresh)
    })
    return () => {
      alive = false
    }
  }, [service])

  const corner = size * 0.225
  const placeholder = (
    <RoundedRectangle
      cornerRadius={corner}
      style="continuous"
      fill="tertiarySystemFill"
      frame={{ width: size, height: size }}
    />
  )
  if (!url) return placeholder

  return (
    <CachedImage
      url={iconAt(url, size)}
      width={size}
      height={size}
      shape={{ type: "rect", cornerRadius: corner, style: "continuous" }}
      placeholder={placeholder}
    />
  )
}
