import { Button, ForEach, HStack, Image, List, Menu, Picker, Text, useEffect, useObservable, useRef, useState } from "scripting"
import type { LibraryTrack } from "../../services/library"
import type { DownloadQueue, QueueItem } from "../../services/queue"
import { SAVED_ORDERS, type SavedOrder } from "../../services/settings"
import type { AppController } from "../app/controller"
import { useStrings } from "../i18n"
import { CloseButton } from "../shared/close-button"
import { useLibraryTracks } from "../shared/downloads"
import { SELECTION } from "../shared/motion"
import { paintOf } from "../shared/paint"
import { stageOf, useQueueItems } from "../shared/queue"
import type { OpenRoute } from "../shared/route"
import { AlbumHeader, AlbumTrack, EXPAND } from "./album"
import { DownloadRow } from "./row"
import { rowsOf, savedTracksIn, type DownloadListInput, type DownloadListRow } from "./rows"
import type { SavedGroup } from "./saved"
import { canRedownload, openSavedAlbum, playSaved, redownload, removeSaved, shareSaved } from "./saved-actions"
import { SavedGroupRow, SavedTrackRow, type SavedCommands } from "./saved-row"
import { markOf, toggled, type Selection } from "./selection"
import { isRetryable, isRunning } from "./status"

function sameRows(left: DownloadListRow[], right: DownloadListRow[]): boolean {
  return left.length === right.length && left.every((row, position) => row.id === right[position].id)
}

export function DownloadList({ app, items, tracks, open, exit, initiallyExpanded = [], initialQuery = "", initialSelection = null }: {
  app: AppController
  items: QueueItem[]
  tracks: LibraryTrack[] | null
  open: OpenRoute
  exit: () => void
  initiallyExpanded?: string[]
  initialQuery?: string
  initialSelection?: Selection | null
}) {
  const t = useStrings()
  const [query, setQuery] = useState<string>(initialQuery)
  const order = useObservable<SavedOrder>(app.settings().savedOrder)
  const expansion = useObservable<ReadonlySet<string>>(() => new Set(initiallyExpanded))
  const chosenPaths = useObservable<Selection | null>(initialSelection)
  const selection = chosenPaths.value
  const input: DownloadListInput = { items, tracks, expanded: expansion.value, order: order.value, query, selection }
  const inputs = useRef<DownloadListInput>(input)
  inputs.current = input
  const rows = useObservable<DownloadListRow[]>(() => rowsOf(input))
  const latest = useRef<DownloadListRow[]>(rows.value)
  const shownQuery = useRef<string>(query)

  useEffect(() => {
    const previous = latest.current as DownloadListRow[]
    const next = rowsOf(input)
    latest.current = next
    const show = (): void => rows.setValue(latest.current as DownloadListRow[])
    const typing = shownQuery.current !== query
    shownQuery.current = query
    if (typing || previous.length === 0 || sameRows(previous, next)) show()
    else void withAnimation(EXPAND, show)
  }, [items, tracks, query])

  const animate = (animation: Animation, change: () => Partial<DownloadListInput>): void => {
    void withAnimation(animation, () => {
      const next = rowsOf({ ...(inputs.current as DownloadListInput), ...change() })
      latest.current = next
      rows.setValue(next)
    })
  }
  const changeSelection = (change: (current: Selection | null) => Selection | null): void => animate(SELECTION, () => {
    const next = change(chosenPaths.value)
    chosenPaths.setValue(next)
    return { selection: next }
  })

  const toggle = (id: string): void => {
    animate(EXPAND, () => {
      const next = new Set(expansion.value)
      if (!next.delete(id)) next.add(id)
      expansion.setValue(next)
      return { expanded: next }
    })
  }
  const select = (targets: LibraryTrack[]): void => {
    changeSelection(current => current === null ? null : toggled(current, targets))
  }
  const begin = (): void => changeSelection(() => new Set<string>())
  const finish = (): void => changeSelection(() => null)
  const sort = (value: string): void => {
    const next = SAVED_ORDERS.find(candidate => candidate === value) ?? "recent"
    animate(EXPAND, () => {
      order.setValue(next)
      return { order: next }
    })
    app.configure({ savedOrder: next })
  }
  const command = (run: (queue: DownloadQueue) => void) => (): void => {
    app.engine().then(({ queue }) => run(queue)).catch(() => {})
  }
  const cancel = (targets: QueueItem[]) => (): void => {
    for (const item of targets) app.cancel(item.id)
  }
  const retry = (targets: QueueItem[]) => (): void => app.download(targets.map(item => item.media))

  const savedCommands = (group: SavedGroup, targets: LibraryTrack[], title: string, focus: string | null): SavedCommands => ({
    share: () => { void shareSaved(targets) },
    redownload: canRedownload(targets) ? () => redownload(app, targets) : null,
    openAlbum: group.albumId === null ? null : () => { void openSavedAlbum(app, group, focus, open) },
    remove: () => { void removeSaved(app, t.downloads.confirmDelete(title, targets.length), targets) },
  })

  const unfinished = items.filter(item => ["failed", "cancelled"].includes(stageOf(item)))
  const retryable = unfinished.filter(item => stageOf(item) === "failed" && isRetryable(item))
  const running = items.some(isRunning)
  const saved = tracks !== null && tracks.length > 0
  const visible = savedTracksIn(rows.value)
  const chosen = selection === null ? [] : (tracks ?? []).filter(track => selection.has(track.path))
  const allChosen = selection !== null && markOf(visible, selection) === "all"
  const empty = rows.value.length > 0 || (tracks === null && query === "") ? null : query.trim() === "" ? t.downloads.empty : t.search.nothing(query.trim())

  const render = (row: DownloadListRow) => {
    switch (row.kind) {
      case "single": return <DownloadRow key={row.id} app={app} item={row.item} cancel={cancel([row.item])} retry={retry([row.item])} />
      case "track": return <AlbumTrack key={row.id} app={app} item={row.item} paint={paintOf(row.artwork)} cancel={cancel([row.item])} retry={retry([row.item])} />
      case "album": return (
        <AlbumHeader
          key={row.id}
          app={app}
          group={row.group}
          expanded={row.expanded}
          toggle={() => toggle(row.id)}
          cancel={cancel(row.group.items.filter(isRunning))}
          retry={retry(row.group.items.filter(isRetryable))}
        />
      )
      case "saved-group": {
        const { group } = row
        const [first] = group.tracks
        const alone = group.tracks.length === 1
        return (
          <SavedGroupRow
            key={row.id}
            group={group}
            expanded={row.expanded}
            note={row.note}
            mark={row.mark}
            press={!alone ? () => toggle(row.id) : row.mark === null ? () => { void playSaved(first) } : () => select(group.tracks)}
            select={() => select(group.tracks)}
            commands={savedCommands(group, group.tracks, group.title, alone ? first.trackId : null)}
          />
        )
      }
      case "saved-track": {
        const { track } = row
        return (
          <SavedTrackRow
            key={row.id}
            track={track}
            artwork={row.group.artwork}
            note={row.note}
            mark={row.mark}
            press={row.mark === null ? () => { void playSaved(track) } : () => select([track])}
            commands={savedCommands(row.group, [track], track.title, track.trackId)}
          />
        )
      }
    }
  }

  return (
    <List
      navigationTitle={selection === null ? t.tabs.downloads : t.collection.selected(chosen.length)}
      navigationBarTitleDisplayMode="inline"
      listStyle="plain"
      listRowSpacing={0}
      scrollDismissesKeyboard="immediately"
      searchable={{ value: query, onChanged: setQuery, placement: "navigationBarDrawer" }}
      refreshable={async () => (await app.library()).refresh()}
      overlay={empty === null ? undefined : <Text font="title3" foregroundStyle="secondaryLabel" multilineTextAlignment="center" padding={{ horizontal: 32 }}>{empty}</Text>}
      toolbar={{
        topBarLeading: selection === null ? <CloseButton key="close" exit={exit} /> : (
          <Button key={allChosen ? "deselect-all" : "select-all"} title={allChosen ? t.collection.deselectAll : t.collection.selectAll} disabled={visible.length === 0} action={() => select(visible)} />
        ),
        topBarTrailing: selection !== null ? [
          <Button title={t.downloads.share} systemImage="square.and.arrow.up" labelStyle="iconOnly" disabled={chosen.length === 0} action={() => { void shareSaved(chosen) }} />,
          <Button title={t.downloads.delete} systemImage="trash" labelStyle="iconOnly" disabled={chosen.length === 0} action={() => { void removeSaved(app, t.downloads.confirmDeleteSelected(chosen.length), chosen, finish) }} />,
          <Button title={t.common.done} systemImage="checkmark" labelStyle="iconOnly" action={finish} />,
        ] : (
          <Menu label={<HStack><Image systemName="ellipsis" accessibilityLabel={t.common.more} /></HStack>} disabled={items.length === 0 && !saved}>
            {saved ? <Button title={t.collection.select} systemImage="checkmark.circle" action={begin} /> : null}
            {retryable.length > 0 ? <Button title={t.downloads.retryAll} systemImage="arrow.clockwise" action={retry(retryable)} /> : null}
            {unfinished.length > 0 ? <Button title={t.downloads.clearFailed} systemImage="xmark.bin" action={command(queue => queue.remove(unfinished.map(item => item.id)))} /> : null}
            {running ? <Button title={t.downloads.cancelAll} systemImage="xmark" role="destructive" action={command(queue => queue.cancelAll())} /> : null}
            {saved ? (
              <Picker title={t.downloads.sort} value={order.value} onChanged={sort} pickerStyle="inline">
                {SAVED_ORDERS.map(candidate => <Text key={candidate} tag={candidate}>{t.downloads.orders[candidate]}</Text>)}
              </Picker>
            ) : null}
          </Menu>
        ),
      }}
    >
      <ForEach data={rows} builder={render} />
    </List>
  )
}

export function DownloadsScreen({ app, open, exit }: { app: AppController; open: OpenRoute; exit: () => void }) {
  return <DownloadList app={app} items={useQueueItems(app)} tracks={useLibraryTracks(app)} open={open} exit={exit} />
}
