import { Rectangle, useState, type VirtualNode } from "scripting"

export interface Page<T> {
  shown: readonly T[]
  more: VirtualNode | null
}

export function usePage<T>(items: readonly T[], size: number): Page<T> {
  const [limit, setLimit] = useState(size)
  return {
    shown: items.slice(0, limit),
    more: limit < items.length
      ? <Rectangle key={`more-${limit}`} fill="clear" frame={{ width: 1, height: 1 }} onAppear={() => setLimit(limit + size)} />
      : null,
  }
}
