import { AbortController, useEffect, useRef, useState, type AbortSignal } from "scripting"
import type { BrowseItem, BrowsePage } from "../../services/catalog"
import { explainError } from "./errors"

export type Loadable<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "failed"; message: string }

export function useLoad<T>(load: (signal: AbortSignal, publish: (partial: T) => void) => Promise<T>, deps: any[]): { state: Loadable<T>; retry: () => void } {
  const [state, setState] = useState<Loadable<T>>({ status: "loading" })
  const [attempt, setAttempt] = useState<number>(0)
  useEffect(() => {
    const controller = new AbortController()
    setState({ status: "loading" })
    const publish = (value: T): void => { if (!controller.signal.aborted) setState({ status: "ready", value }) }
    load(controller.signal, publish).then(
      publish,
      error => { if (!controller.signal.aborted) setState({ status: "failed", message: explainError(error) }) },
    )
    return () => controller.abort()
  }, [...deps, attempt])
  return { state, retry: () => setAttempt(value => value + 1) }
}

export interface Pages {
  items: BrowseItem[]
  loading: boolean
  error: string | null
  more: boolean
  loadMore: () => void
}

type LoadPage = (cursor: string | null, signal: AbortSignal) => Promise<BrowsePage>

interface PagesState {
  items: BrowseItem[]
  next: string | null
  started: boolean
  loading: boolean
  error: string | null
}

export function usePages(loadPage: LoadPage, first: BrowsePage | null, deps: any[]): Pages {
  const initial: PagesState = { items: first?.items ?? [], next: first?.next ?? null, started: first !== null, loading: first === null, error: null }
  const [state, setState] = useState<PagesState>(initial)
  const current = useRef<PagesState>(initial)
  const controller = useRef<AbortController | null>(null)

  const update = (patch: Partial<PagesState>): void => {
    current.current = { ...(current.current as PagesState), ...patch }
    setState(current.current)
  }

  const run = async (cursor: string | null): Promise<void> => {
    const active = controller.current
    if (active === null || active === undefined) return
    update({ loading: true, error: null })
    try {
      const page = await loadPage(cursor, active.signal)
      if (active.signal.aborted) return
      update({ items: [...(current.current as PagesState).items, ...page.items], next: page.next, started: true, loading: false })
    } catch (error) {
      if (!active.signal.aborted) update({ loading: false, error: explainError(error) })
    }
  }

  useEffect(() => {
    const active = new AbortController()
    controller.current = active
    update(initial)
    if (first === null) void run(null)
    return () => active.abort()
  }, deps)

  return {
    items: state.items,
    loading: state.loading,
    error: state.error,
    more: !state.started || state.next !== null,
    loadMore: () => {
      const now = current.current as PagesState
      if (now.loading) return
      if (!now.started) void run(null)
      else if (now.next !== null) void run(now.next)
    },
  }
}
