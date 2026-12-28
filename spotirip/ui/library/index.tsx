import {
  Button,
  HStack,
  Image,
  LazyVStack,
  ProgressView,
  Rectangle,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useState,
} from "scripting"
import type { LibraryItem, UserProfile } from "../../services/spotify"
import { errorText, useAppState, type AppController } from "../app/controller"
import type { OpenRoute } from "../app/stack"
import { AvatarBadge, LikedSongsCover } from "../shared/artwork"
import { cachedLibrary, loadUserLibrary, type LibrarySnapshot } from "../shared/data"
import {
  COVER_SIZE,
  SPOTIFY_BG,
  SPOTIFY_DANGER,
  SPOTIFY_GREEN,
  SPOTIFY_TEXT,
  SPOTIFY_TEXT_MUTED,
} from "../shared/theme"
import {
  ChevronIcon,
  ChipBar,
  EmptyCard,
  MediaListRow,
  PrimaryPillButton,
  kindLabel,
  type ChipOption,
} from "../shared/ui"

type LibraryFilter = "all" | "playlist" | "album" | "artist" | "podcast"

const FILTER_CHIPS: Array<ChipOption<LibraryFilter>> = [
  { id: "all", label: "全部" },
  { id: "playlist", label: "播放清單" },
  { id: "album", label: "專輯" },
  { id: "artist", label: "藝人" },
  { id: "podcast", label: "節目" },
]

function itemIcon(item: LibraryItem): string {
  if (item.kind === "artist") return "person.fill"
  return item.kind === "podcast" ? "mic.fill" : "music.note"
}

function itemSubtitle(item: LibraryItem): string {
  const typeText: string = kindLabel(item.kind)
  if (item.subtitle === "") return typeText
  return typeText + " · " + item.subtitle
}

export function LibraryScreen({ app, open, exit }: { app: AppController; open: OpenRoute; exit: () => void }) {
  const state = useAppState(app)
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(() => cachedLibrary(state.username))
  const [filter, setFilter] = useState<LibraryFilter>("all")
  const [loading, setLoading] = useState<boolean>(state.signedIn && cachedLibrary(state.username) === null)
  const [error, setError] = useState<string>("")

  const refresh = async (force: boolean): Promise<void> => {
    if (!app.state().signedIn) {
      setSnapshot(null)
      setError("")
      setLoading(false)
      return
    }
    setLoading(true)
    setError("")
    try {
      const next: LibrarySnapshot = await loadUserLibrary(app, force)
      setSnapshot(next)
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    setError("")
    if (!state.signedIn) {
      setSnapshot(null)
      setLoading(false)
      return
    }
    const existing: LibrarySnapshot | null = cachedLibrary(state.username)
    if (existing !== null) {
      setSnapshot(existing)
      setLoading(false)
      return
    }
    setLoading(true)
    void (async (): Promise<void> => {
      try {
        const next: LibrarySnapshot = await loadUserLibrary(app, false)
        if (!cancelled) setSnapshot(next)
      } catch (failure) {
        if (!cancelled) setError(errorText(failure))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return (): void => { cancelled = true }
  }, [state.signedIn, state.username])

  const profile: UserProfile | null = snapshot?.profile ?? null
  const displayName: string = profile !== null && profile.name !== "" ? profile.name : state.username
  const allItems: LibraryItem[] = snapshot?.items ?? []
  const liked: LibraryItem | undefined = allItems.find((entry: LibraryItem): boolean => entry.kind === "liked")
  const visibleItems: LibraryItem[] = allItems.filter((entry: LibraryItem): boolean => {
    if (entry.kind === "liked") return false
    if (filter === "all") return true
    return entry.kind === filter
  })
  const showLikedRow: boolean = state.signedIn && liked !== undefined && (filter === "all" || filter === "playlist")

  const openLibraryItem = (item: LibraryItem): void => {
    if (item.kind === "playlist") {
      open({
        kind: "playlist",
        uri: item.uri,
        title: item.name,
        subtitle: item.subtitle,
        imageUrl: item.imageUrl,
        accentHex: item.accentHex,
      })
      return
    }
    if (item.kind === "album") {
      open({
        kind: "album",
        uri: item.uri,
        title: item.name,
        subtitle: item.subtitle,
        imageUrl: item.imageUrl,
        accentHex: item.accentHex,
      })
      return
    }
    if (item.kind === "podcast") {
      open({
        kind: "show",
        uri: item.uri,
        title: item.name,
        subtitle: item.subtitle,
        imageUrl: item.imageUrl,
        accentHex: item.accentHex,
      })
      return
    }
    if (item.kind === "artist") {
      open({
        kind: "artist",
        uri: item.uri,
        title: item.name,
        imageUrl: item.imageUrl,
        accentHex: item.accentHex,
      })
    }
  }

  return (
    <ZStack
      navigationTitle="我的"
      navigationBarTitleDisplayMode="inline"
      background={<Rectangle fill={SPOTIFY_BG} ignoresSafeArea={true} />}
      toolbar={{
        topBarLeading: <Button title="關閉" systemImage="xmark" labelStyle="iconOnly" action={exit} />,
        topBarTrailing: (
          <Button
            title="設定"
            systemImage="gearshape"
            labelStyle="iconOnly"
            action={() => open({ kind: "settings" })}
          />
        ),
      }}
    >
      <ScrollView refreshable={async () => { await refresh(true) }} scrollIndicator="hidden">
        <VStack alignment="leading" spacing={14} padding={{ top: 6, bottom: 28 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {!state.signedIn ? (
            <VStack padding={{ top: 24 }} frame={{ maxWidth: "infinity" }}>
              <EmptyCard
                icon="person.crop.circle.fill"
                title="登入 Spotify"
                action={<PrimaryPillButton title="登入帳號" action={() => open({ kind: "login" })} />}
              />
            </VStack>
          ) : (
            <>
              <HStack spacing={12} padding={{ horizontal: 16, vertical: 4 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                <AvatarBadge
                  name={displayName}
                  url={profile?.avatarUrl ?? ""}
                  colorHex={profile?.avatarColor ?? ""}
                  size={40}
                />
                <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  <Text font="headline" fontWeight="bold" foregroundStyle={SPOTIFY_TEXT} lineLimit={1}>
                    {displayName}
                  </Text>
                  <Text font="caption" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
                    {"@" + state.username}
                  </Text>
                </VStack>
              </HStack>

              <ChipBar items={FILTER_CHIPS} selected={filter} onSelect={setFilter} />

              {error !== "" ? (
                <Text font="footnote" foregroundStyle={SPOTIFY_DANGER} padding={{ horizontal: 16 }}>
                  {error}
                </Text>
              ) : null}

              {loading && snapshot === null ? (
                <HStack padding={{ vertical: 40 }} frame={{ maxWidth: "infinity" }}>
                  <Spacer />
                  <ProgressView tint={SPOTIFY_GREEN} />
                  <Spacer />
                </HStack>
              ) : !showLikedRow && visibleItems.length === 0 ? (
                <EmptyCard icon="music.note.list" title="沒有項目" />
              ) : (
                <LazyVStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  {showLikedRow && liked !== undefined ? (
                    <Button
                      key="liked-songs"
                      buttonStyle="plain"
                      frame={{ maxWidth: "infinity" }}
                      action={() => open({ kind: "liked", count: liked.count })}
                    >
                      <HStack
                        spacing={12}
                        padding={{ horizontal: 16, vertical: 7 }}
                        frame={{ maxWidth: "infinity", alignment: "leading" }}
                        contentShape="rect"
                      >
                        <LikedSongsCover size={COVER_SIZE.row} radius={6} />
                        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                          <Text font="body" fontWeight="semibold" foregroundStyle={SPOTIFY_TEXT} lineLimit={1}>
                            {liked.name}
                          </Text>
                          <HStack spacing={5}>
                            {liked.pinned ? (
                              <Image systemName="pin.fill" font="caption2" foregroundStyle={SPOTIFY_GREEN} />
                            ) : null}
                            <Text font="footnote" foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>
                              {"播放清單 · " + liked.count.toLocaleString("en-US") + " 首歌曲"}
                            </Text>
                          </HStack>
                        </VStack>
                        <ChevronIcon />
                      </HStack>
                    </Button>
                  ) : null}
                  {visibleItems.map((item: LibraryItem) => (
                    <MediaListRow
                      key={item.uri}
                      title={item.name}
                      subtitle={itemSubtitle(item)}
                      imageUrl={item.imageUrl}
                      circle={item.kind === "artist"}
                      icon={itemIcon(item)}
                      action={() => openLibraryItem(item)}
                    />
                  ))}
                </LazyVStack>
              )}
            </>
          )}
        </VStack>
      </ScrollView>
    </ZStack>
  )
}
