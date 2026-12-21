import {
  VStack,
  HStack,
  Text,
  Spacer,
  Button,
  Image,
  TextField,
  Rectangle,
  ScrollView,
  ProgressView,
  useState,
  useEffect,
} from "scripting"
import type { AppStore } from "../store"
import type { Destination, DestinationChoice, TopicChoice } from "../gateway"
import { loadErrorOf } from "../errors"
import type { UiError } from "../errors"
import { t, errorText } from "../i18n"
import { usePalette, fonts, layout } from "../theme"
import { UnderlineField } from "../components/UnderlineField"

export type Loadable<T> = { kind: "loading" } | { kind: "failed"; error: UiError } | { kind: "ready"; items: T }

export interface PickerRow {
  key: string
  title: string
  selected: boolean
  drillsIn: boolean
  onPress: () => void
}

function Row({ row }: { row: PickerRow }) {
  const p = usePalette()
  return (
    <VStack spacing={0}>
      <Button action={row.onPress} buttonStyle="plain" frame={{ maxWidth: "infinity" }}>
        <HStack spacing={12} padding={{ vertical: 14 }} contentShape="rect">
          <Text font={fonts.ping(17, "Medium")} foregroundStyle={p.ink} lineLimit={1} truncationMode="tail">
            {row.title}
          </Text>
          <Spacer />
          {row.selected ? <Image systemName="checkmark" foregroundStyle={p.vermilion} font={14} /> : null}
          {row.drillsIn ? <Image systemName="chevron.right" foregroundStyle={p.muted} font={13} /> : null}
        </HStack>
      </Button>
      <Rectangle fill={p.hairline} frame={{ height: 1, maxWidth: "infinity" }} />
    </VStack>
  )
}

export function PickerView({
  title,
  query,
  onQuery,
  state,
  rows,
  onBack,
  onRetry,
}: {
  title: string
  query?: string
  onQuery?: (v: string) => void
  state: Loadable<unknown>
  rows: PickerRow[]
  onBack: () => void
  onRetry: () => void
}) {
  const p = usePalette()
  const s = t().picker
  const [focused, setFocused] = useState(false)
  return (
    <ScrollView
      background={<Rectangle fill={p.paper} ignoresSafeArea={true} />}
      presentationDetents={["medium", "large"]}
      presentationDragIndicator="visible"
    >
      <VStack alignment="leading" spacing={0} padding={{ horizontal: layout.margin, top: 24, bottom: 32 }}>
        <Button action={onBack} buttonStyle="plain" accessibilityLabel={s.back}>
          <Image systemName="chevron.left" foregroundStyle={p.ink} font={18} frame={{ width: 28, height: 28, alignment: "leading" }} />
        </Button>
        <Text font={fonts.title(26)} foregroundStyle={p.ink} padding={{ top: 8 }} lineLimit={1} truncationMode="tail">
          {title}
        </Text>
        {onQuery ? (
          <VStack padding={{ top: 16 }}>
            <UnderlineField focused={focused}>
              <HStack spacing={8}>
                <Image systemName="magnifyingglass" foregroundStyle={p.muted} font={14} />
                <TextField
                  title=""
                  value={query ?? ""}
                  onChanged={onQuery}
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  textInputAutocapitalization="never"
                  autocorrectionDisabled={true}
                  frame={{ maxWidth: "infinity" }}
                  font={fonts.ping(15)}
                  foregroundStyle={p.ink}
                  tint={p.ink}
                />
              </HStack>
            </UnderlineField>
          </VStack>
        ) : null}
        <VStack spacing={0} padding={{ top: 12 }}>
          {rows.map((row) => (
            <Row key={row.key} row={row} />
          ))}
        </VStack>
        {state.kind === "loading" ? (
          <HStack padding={{ top: 24 }} frame={{ maxWidth: "infinity" }}>
            <ProgressView progressViewStyle="circular" />
          </HStack>
        ) : null}
        {state.kind === "failed" ? (
          <VStack alignment="leading" spacing={10} padding={{ top: 20 }}>
            <Text font={fonts.mono(11)} foregroundStyle={p.vermilion}>{errorText(state.error)}</Text>
            <Button action={onRetry} buttonStyle="plain">
              <Text font={fonts.ping(15, "Semibold")} foregroundStyle={p.ink}>{s.retry}</Text>
            </Button>
          </VStack>
        ) : null}
      </VStack>
    </ScrollView>
  )
}

function sameChoice(dest: Destination | null, choice: DestinationChoice): boolean {
  return !!dest && dest.kind === choice.kind && dest.id === choice.id
}

export function matchesQuery(title: string, query: string): boolean {
  const q = query.trim().toLowerCase()
  return !q || title.toLowerCase().includes(q)
}

function DestinationList({
  store,
  current,
  onPick,
  onOpenForum,
  onBack,
}: {
  store: AppStore
  current: Destination | null
  onPick: (dest: Destination | null) => void
  onOpenForum: (choice: DestinationChoice) => void
  onBack: () => void
}) {
  const [state, setState] = useState<Loadable<DestinationChoice[]>>({ kind: "loading" })
  const [query, setQuery] = useState("")
  const load = (refresh: boolean) => {
    setState({ kind: "loading" })
    store.listDestinations(refresh).then(
      (items) => setState({ kind: "ready", items }),
      (e) => setState({ kind: "failed", error: loadErrorOf(e) }),
    )
  }
  useEffect(() => load(false), [])

  const rows: PickerRow[] = []
  const savedMessages = t().savedMessages
  if (matchesQuery(savedMessages, query)) {
    rows.push({ key: "saved", title: savedMessages, selected: !current, drillsIn: false, onPress: () => onPick(null) })
  }
  if (state.kind === "ready") {
    for (const c of state.items) {
      if (!matchesQuery(c.title, query)) continue
      rows.push({
        key: `${c.kind}:${c.id}`,
        title: c.title,
        selected: sameChoice(current, c),
        drillsIn: c.forum,
        onPress: () =>
          c.forum ? onOpenForum(c) : onPick({ kind: c.kind, id: c.id, accessHash: c.accessHash, title: c.title }),
      })
    }
  }
  return (
    <PickerView
      title={t().picker.title}
      query={query}
      onQuery={setQuery}
      state={state}
      rows={rows}
      onBack={onBack}
      onRetry={() => load(true)}
    />
  )
}

function TopicList({
  store,
  forum,
  current,
  onPick,
  onBack,
}: {
  store: AppStore
  forum: DestinationChoice
  current: Destination | null
  onPick: (dest: Destination) => void
  onBack: () => void
}) {
  const [state, setState] = useState<Loadable<TopicChoice[]>>({ kind: "loading" })
  const load = () => {
    setState({ kind: "loading" })
    store.listTopics(forum).then(
      (items) => setState({ kind: "ready", items }),
      (e) => setState({ kind: "failed", error: loadErrorOf(e) }),
    )
  }
  useEffect(() => load(), [])

  const base: Destination = { kind: forum.kind, id: forum.id, accessHash: forum.accessHash, title: forum.title }
  const here = sameChoice(current, forum)
  const rows: PickerRow[] = [
    { key: "general", title: t().picker.noTopic, selected: here && !current?.topicId, drillsIn: false, onPress: () => onPick(base) },
  ]
  if (state.kind === "ready") {
    for (const t of state.items) {
      rows.push({
        key: String(t.id),
        title: t.title,
        selected: here && current?.topicId === t.id,
        drillsIn: false,
        onPress: () => onPick({ ...base, topicId: t.id, topicTitle: t.title }),
      })
    }
  }
  return <PickerView title={forum.title} state={state} rows={rows} onBack={onBack} onRetry={load} />
}

export function DestinationPicker({
  store,
  current,
  onDone,
}: {
  store: AppStore
  current: Destination | null
  onDone: () => void
}) {
  const [forum, setForum] = useState<DestinationChoice | null>(null)
  const pick = (dest: Destination | null) => {
    HapticFeedback.selection()
    store.setDestination(dest)
    onDone()
  }
  if (forum) {
    return <TopicList store={store} forum={forum} current={current} onPick={pick} onBack={() => setForum(null)} />
  }
  return <DestinationList store={store} current={current} onPick={pick} onOpenForum={setForum} onBack={onDone} />
}
