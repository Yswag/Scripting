import { Button, HStack, Image, LazyVStack, ProgressView, ScrollView, Text, VStack, useRef, useState } from "scripting"
import { t } from "../i18n"
import type { DirectoryEntry, DirectoryProgress } from "../sources"
import { AppIcon, EDGE, EmptyState, FADE, Hairline, RISE, SETTLE, SkeletonRows } from "./design"
import { engine } from "./engine"
import { glassSurface } from "./glass"
import { DIRECTORY_NAME, sourceDirectory, sourceErrorText, sourceLibrary, useSources } from "./source-manager"

const PROGRESS_LINGER_MS = 500
const PROGRESS_INTERVAL_MS = 100

interface Row {
  url: string
  title: string
  summary?: string
  iconURL?: string
  added: boolean
}

function rowsOf(entries: DirectoryEntry[], query: string): Row[] {
  const added = new Map(sourceLibrary().list.map(entry => [entry.url, entry.source]))
  const needle = query.trim().toLowerCase()
  return entries
    .map((entry): Row => {
      const profile = sourceDirectory().profile(entry.url)
      const source = added.get(entry.url)
      return {
        url: entry.url,
        title: profile?.name ?? source?.name ?? entry.title,
        summary: profile?.summary,
        iconURL: profile?.iconURL ?? source?.iconURL,
        added: added.has(entry.url),
      }
    })
    .filter(row => needle.length === 0 || `${row.title}\n${row.summary ?? ""}\n${row.url}`.toLowerCase().includes(needle))
}

function DirectoryRow({ row, busy, onAdd }: { row: Row, busy: boolean, onAdd: () => void }) {
  return (
    <Button action={onAdd} buttonStyle="plain" disabled={row.added || busy}>
      <HStack spacing={14} padding={{ vertical: 12 }} frame={{ maxWidth: "infinity" }} contentShape="rect">
        <AppIcon url={row.iconURL} name={row.title} size={52} />
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="body" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{row.title}</Text>
          {row.summary !== undefined
            ? <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1}>{row.summary}</Text>
            : null}
        </VStack>
        {busy
          ? <ProgressView controlSize="small" />
          : (
            <Image
              systemName={row.added ? "checkmark" : "plus.circle"}
              font={row.added ? "body" : "title2"}
              foregroundStyle="label"
              accessibilityLabel={row.added ? t("sources.added") : t("sources.add")}
            />
          )}
      </HStack>
    </Button>
  )
}

function ProgressPill({ progress }: { progress: DirectoryProgress | null }) {
  return (
    <VStack spacing={0} frame={{ maxWidth: "infinity" }} animation={{ animation: SETTLE, value: progress !== null }}>
      {progress !== null
        ? (
          <HStack key="progress" padding={{ horizontal: 16, bottom: 8 }} transition={RISE}>
            <HStack spacing={14} padding={{ horizontal: 18, vertical: 14 }} frame={{ maxWidth: "infinity" }} {...glassSurface("capsule")}>
              <ProgressView
                value={progress.done}
                total={progress.total}
                progressViewStyle="linear"
                tint="label"
                animation={{ animation: SETTLE, value: progress.done }}
              />
              <Text font="subheadline" fontWeight="semibold" monospacedDigit foregroundStyle="label" fixedSize>
                {`${progress.done}/${progress.total}`}
              </Text>
            </HStack>
          </HStack>
        )
        : <VStack key="idle" frame={{ height: 0 }} transition={FADE} />}
    </VStack>
  )
}

export function SourceDirectoryPage() {
  useSources()
  const [entries, setEntries] = useState<DirectoryEntry[]>(() => sourceDirectory().cached())
  const [failure, setFailure] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [adding, setAdding] = useState<string[]>([])
  const [progress, setProgress] = useState<DirectoryProgress | null>(null)
  const visit = useRef(0)

  const load = async (): Promise<void> => {
    const current = ++visit.current
    const left = (): boolean => visit.current !== current
    let described = describe(entries, left)
    setFailure(null)
    try {
      const listed = await sourceDirectory().load()
      if (left()) return
      setEntries(listed)
      const urls = new Set(entries.map(entry => entry.url))
      if (listed.some(entry => !urls.has(entry.url))) described = described.then(() => describe(listed, left))
    } catch (error) {
      if (left()) return
      setFailure(sourceErrorText(error))
    }
    void described.then(() => {
      setTimeout(() => { if (!left()) setProgress(null) }, PROGRESS_LINGER_MS)
    })
  }

  const describe = async (listed: DirectoryEntry[], left: () => boolean): Promise<void> => {
    let latest: DirectoryProgress | null = null
    const show = (next: DirectoryProgress): void => {
      const scheduled = latest !== null
      latest = next
      if (scheduled) return
      setTimeout(() => {
        if (!left()) setProgress(latest)
        latest = null
      }, PROGRESS_INTERVAL_MS)
    }
    await sourceDirectory().describe(listed, show, () => left() || engine.isRunning)
  }

  const leave = (): void => {
    visit.current++
    setProgress(null)
  }

  const add = async (url: string): Promise<void> => {
    setAdding(current => [...current, url])
    try {
      await sourceLibrary().add(url)
    } catch (error) {
      await Dialog.alert({ title: t("sources.add"), message: sourceErrorText(error) })
    } finally {
      setAdding(current => current.filter(item => item !== url))
    }
  }

  const rows = rowsOf(entries, query)
  return (
    <ScrollView
      navigationTitle={DIRECTORY_NAME}
      navigationBarTitleDisplayMode="inline"
      searchable={{ value: query, onChanged: setQuery, prompt: t("sources.searchDirectory"), placement: "navigationBarDrawerAlwaysDisplay" }}
      refreshable={load}
      onAppear={() => { void load() }}
      onDisappear={leave}
      safeAreaInset={{ bottom: { content: <ProgressPill progress={progress} /> } }}
    >
      {entries.length === 0
        ? failure === null
          ? <VStack padding={{ horizontal: EDGE, top: 12 }}><SkeletonRows count={6} /></VStack>
          : <EmptyState systemImage="wifi.exclamationmark" title={failure} action={{ title: t("sources.refresh"), run: () => { void load() } }} />
        : rows.length === 0
          ? <EmptyState systemImage="magnifyingglass" title={t("sources.noResults")} />
          : (
            <LazyVStack spacing={0} padding={{ horizontal: EDGE, bottom: 40 }}>
              {rows.map((row, index) => (
                <VStack key={row.url} spacing={0}>
                  {index > 0 ? <Hairline /> : null}
                  <DirectoryRow row={row} busy={adding.includes(row.url)} onAdd={() => { void add(row.url) }} />
                </VStack>
              ))}
            </LazyVStack>
          )}
    </ScrollView>
  )
}
