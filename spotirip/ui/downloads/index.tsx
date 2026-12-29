import {
  Button,
  HStack,
  Image,
  LazyVStack,
  Menu,
  Rectangle,
  ScrollView,
  Text,
  VStack,
  ZStack,
  useMemo,
  useState,
} from "scripting"
import type { QueueItem } from "../../services/queue"
import { useAppState, type AppController } from "../app/controller"
import type { OpenRoute } from "../app/stack"
import {
  SPOTIFY_BG,
  SPOTIFY_GREEN,
  SPOTIFY_TEXT,
  SPOTIFY_TEXT_MUTED,
  cardBackground,
} from "../shared/theme"
import {
  ChipBar,
  EmptyCard,
  PrimaryPillButton,
  SectionHeader,
  formatSize,
  type ChipOption,
} from "../shared/ui"
import { QueueGroupCard, QueueSingleCard, SavedAlbumCard, SavedSingleCard } from "./cards"
import { activeQueueTracking, groupQueueItems, type DownloadQueueGroup, type QueueGroupItem } from "./groups"
import { deleteSavedFiles, groupSavedTracks, type SavedAlbumGroup, type SavedTrack } from "./saved"

type DownloadsTab = "all" | "queue" | "saved"

interface PendingDelete {
  title: string
  paths: string[]
}

export function DownloadsScreen({ app, open, exit }: { app: AppController; open: OpenRoute; exit: () => void }) {
  const state = useAppState(app)
  const [tab, setTab] = useState<DownloadsTab>("all")
  const tracks: SavedTrack[] = state.saved
  const [expandedKeys, setExpandedKeys] = useState<string[]>([])
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null)

  const allQueueGroups: DownloadQueueGroup[] = useMemo<DownloadQueueGroup[]>(
    () => groupQueueItems(state.queue),
    [state.queue],
  )
  const unsettledQueueGroups: DownloadQueueGroup[] = useMemo<DownloadQueueGroup[]>(
    () => allQueueGroups.filter((group: DownloadQueueGroup): boolean => !group.settled),
    [allQueueGroups],
  )
  const activeTracking = useMemo(() => activeQueueTracking(unsettledQueueGroups), [unsettledQueueGroups])
  const allSavedGroups: SavedAlbumGroup[] = useMemo<SavedAlbumGroup[]>(() => groupSavedTracks(tracks), [tracks])
  const settledSavedGroups: SavedAlbumGroup[] = useMemo<SavedAlbumGroup[]>(() => {
    if (activeTracking.paths.size === 0 && activeTracking.links.size === 0) return allSavedGroups
    const filteredTracks: SavedTrack[] = tracks.filter((track: SavedTrack): boolean => {
      if (activeTracking.paths.has(track.path)) return false
      if (track.spotifyLink !== "" && activeTracking.links.has(track.spotifyLink)) return false
      return true
    })
    return groupSavedTracks(filteredTracks)
  }, [tracks, allSavedGroups, activeTracking])

  const visibleQueueGroups: DownloadQueueGroup[] = tab === "queue" ? allQueueGroups : unsettledQueueGroups
  const visibleSavedGroups: SavedAlbumGroup[] = tab === "saved" ? allSavedGroups : settledSavedGroups

  const isExpanded = (key: string): boolean => expandedKeys.includes(key)
  const toggleExpand = (key: string): void => {
    setExpandedKeys((prev: string[]): string[] => (
      prev.includes(key) ? prev.filter((entry: string): boolean => entry !== key) : prev.concat(key)
    ))
  }

  const cancelGroup = (group: QueueGroupItem): void => {
    for (const item of group.items) {
      if (item.status === "pending" || item.status === "running") app.cancel(item.id)
    }
  }

  const retryGroup = (group: QueueGroupItem): void => {
    for (const item of group.items) {
      if (item.status === "failed" || item.status === "cancelled") app.retry(item.id)
    }
  }

  const removeGroup = (group: QueueGroupItem): void => {
    for (const item of group.items) app.remove(item.id)
  }

  const sharePaths = (paths: string[]): void => {
    if (paths.length === 0) return
    void ShareSheet.present(paths)
  }

  const busy: boolean = state.queue.some((item: QueueItem): boolean => item.status === "pending" || item.status === "running")
  const finished: boolean = state.queue.some((item: QueueItem): boolean =>
    item.status === "done" || item.status === "skipped" || item.status === "failed" || item.status === "cancelled",
  )
  const visibleSavedTrackCount: number = visibleSavedGroups.reduce((sum: number, group: SavedAlbumGroup): number => sum + group.tracks.length, 0)
  const visibleSavedBytes: number = visibleSavedGroups.reduce((sum: number, group: SavedAlbumGroup): number => sum + group.size, 0)

  const chips: Array<ChipOption<DownloadsTab>> = [
    { id: "all", label: "全部" },
    { id: "queue", label: state.queue.length > 0 ? "佇列 " + String(state.queue.length) : "佇列" },
    { id: "saved", label: tracks.length > 0 ? "已下載 " + String(tracks.length) : "已下載" },
  ]

  const showQueue: boolean = tab === "queue" || (tab === "all" && visibleQueueGroups.length > 0)
  const showSaved: boolean = tab === "saved" || (tab === "all" && visibleSavedGroups.length > 0)
  const bothEmpty: boolean = tab === "all" && visibleQueueGroups.length === 0 && visibleSavedGroups.length === 0

  return (
    <ZStack
      navigationTitle="下載"
      navigationBarTitleDisplayMode="inline"
      background={<Rectangle fill={SPOTIFY_BG} ignoresSafeArea={true} />}
      toolbar={{
        topBarLeading: <Button title="關閉" systemImage="xmark" labelStyle="iconOnly" action={exit} />,
        topBarTrailing: (
          <Menu label={<HStack><Image systemName="ellipsis" foregroundStyle={SPOTIFY_TEXT} /></HStack>}>
            <Button title="重新整理" systemImage="arrow.clockwise" action={() => app.refreshSaved()} />
            {busy ? <Button title="全部取消" systemImage="xmark" role="destructive" action={() => app.cancelAll()} /> : null}
            {finished ? <Button title="清除紀錄" systemImage="trash" action={() => app.clearFinished()} /> : null}
          </Menu>
        ),
      }}
      confirmationDialog={{
        title: pendingDelete !== null
          ? (pendingDelete.paths.length > 1
            ? pendingDelete.title + "（" + String(pendingDelete.paths.length) + " 首）"
            : pendingDelete.title)
          : "",
        titleVisibility: "visible",
        isPresented: pendingDelete !== null,
        onChanged: (shown: boolean) => { if (!shown) setPendingDelete(null) },
        actions: (
          <Button
            title="刪除"
            role="destructive"
            action={() => {
              const target: PendingDelete | null = pendingDelete
              setPendingDelete(null)
              if (target !== null) {
                deleteSavedFiles(target.paths, state.outputDirectory ?? state.settings.outputDirectory)
                app.refreshSaved()
              }
            }}
          />
        ),
      }}
    >
      <ScrollView refreshable={async () => { app.refreshSaved() }} scrollIndicator="hidden">
        <VStack alignment="leading" spacing={16} padding={{ top: 6, bottom: 28 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {!state.signedIn ? (
            <ZStack padding={{ horizontal: 16 }} frame={{ maxWidth: "infinity" }}>
              <HStack spacing={12} padding={{ horizontal: 16, vertical: 14 }} frame={{ maxWidth: "infinity", alignment: "leading" }} background={cardBackground()}>
                <Image systemName="person.crop.circle.fill" font="title2" foregroundStyle={SPOTIFY_GREEN} />
                <Text font="subheadline" fontWeight="semibold" foregroundStyle={SPOTIFY_TEXT} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  Spotify 帳號
                </Text>
                <PrimaryPillButton title="登入" action={() => open({ kind: "login" })} />
              </HStack>
            </ZStack>
          ) : null}

          <ChipBar items={chips} selected={tab} onSelect={setTab} />

          {bothEmpty ? (
            <EmptyCard icon="arrow.down.circle" title="沒有下載項目" />
          ) : null}

          {showQueue ? (
            <VStack alignment="leading" spacing={10} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <SectionHeader
                title="進行中與佇列"
                trailing={
                  finished && tab === "queue" ? (
                    <Button buttonStyle="plain" action={() => app.clearFinished()}>
                      <Text font="footnote" fontWeight="semibold" foregroundStyle={SPOTIFY_TEXT_MUTED}>
                        清除紀錄
                      </Text>
                    </Button>
                  ) : undefined
                }
              />
              {visibleQueueGroups.length === 0 ? (
                <EmptyCard icon="tray" title="佇列是空的" />
              ) : (
                <LazyVStack alignment="leading" spacing={10} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  {visibleQueueGroups.map((group: DownloadQueueGroup) => {
                    if (group.kind === "single") {
                      return (
                        <QueueSingleCard
                          key={group.key}
                          item={group.item}
                          cancel={() => app.cancel(group.item.id)}
                          retry={() => app.retry(group.item.id)}
                          remove={() => app.remove(group.item.id)}
                        />
                      )
                    }
                    const expandKey: string = "q:" + group.key
                    return (
                      <QueueGroupCard
                        key={group.key}
                        group={group}
                        expanded={isExpanded(expandKey)}
                        onToggle={() => toggleExpand(expandKey)}
                        onCancelItem={(id: string) => app.cancel(id)}
                        onRetryItem={(id: string) => app.retry(id)}
                        onCancelGroup={() => cancelGroup(group)}
                        onRetryGroup={() => retryGroup(group)}
                        onRemoveGroup={() => removeGroup(group)}
                      />
                    )
                  })}
                </LazyVStack>
              )}
            </VStack>
          ) : null}

          {showSaved ? (
            <VStack alignment="leading" spacing={10} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <SectionHeader
                title="已下載"
                trailing={
                  visibleSavedTrackCount > 0 ? (
                    <Text font="footnote" monospacedDigit foregroundStyle={SPOTIFY_TEXT_MUTED}>
                      {String(visibleSavedTrackCount) + " 首 · " + formatSize(visibleSavedBytes)}
                    </Text>
                  ) : undefined
                }
              />
              {visibleSavedGroups.length === 0 ? (
                <EmptyCard icon="folder" title="沒有已下載檔案" />
              ) : (
                <LazyVStack alignment="leading" spacing={10} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  {visibleSavedGroups.map((group: SavedAlbumGroup) => {
                    if (group.tracks.length === 1) {
                      return (
                        <SavedSingleCard
                          key={group.key}
                          app={app}
                          group={group}
                          onSharePaths={sharePaths}
                          onRequestDelete={(title: string, paths: string[]) => setPendingDelete({ title, paths })}
                        />
                      )
                    }
                    const expandKey: string = "s:" + group.key
                    return (
                      <SavedAlbumCard
                        key={group.key}
                        app={app}
                        group={group}
                        expanded={isExpanded(expandKey)}
                        onToggle={() => toggleExpand(expandKey)}
                        onSharePaths={sharePaths}
                        onRequestDelete={(title: string, paths: string[]) => setPendingDelete({ title, paths })}
                      />
                    )
                  })}
                </LazyVStack>
              )}
            </VStack>
          ) : null}
        </VStack>
      </ScrollView>
    </ZStack>
  )
}
