import { AbortController, useEffect, useState } from "scripting"
import type { SearchResult } from "../../services/catalog"
import type { AppController } from "../app/controller"
import { explainError } from "../shared/errors"

export interface SearchAnswer {
  term: string
  result: SearchResult
}

export interface SearchState {
  answer: SearchAnswer | null
  loading: boolean
  error: string | null
  retry: () => void
}

type Snapshot = Omit<SearchState, "retry">

const EMPTY: Snapshot = { answer: null, loading: false, error: null }

export function useSearch(app: AppController, term: string): SearchState {
  const [snapshot, setSnapshot] = useState<Snapshot>(EMPTY)
  const [attempt, setAttempt] = useState<number>(0)

  useEffect(() => {
    if (term === "") {
      setSnapshot(EMPTY)
      return
    }
    const controller = new AbortController()
    setSnapshot(previous => ({ answer: previous.answer, loading: true, error: null }))
    app.engine()
      .then(({ catalog }) => catalog.search(term, controller.signal))
      .then(
        result => { if (!controller.signal.aborted) setSnapshot({ answer: { term, result }, loading: false, error: null }) },
        error => { if (!controller.signal.aborted) setSnapshot({ answer: null, loading: false, error: explainError(error) }) },
      )
    return () => controller.abort()
  }, [term, attempt])

  return { ...snapshot, retry: () => setAttempt(value => value + 1) }
}
