import type { Provider } from "../types/index"

export function hasMixedProviders(items: ReadonlyArray<{ provider: Provider }>): boolean {
  const first: Provider | undefined = items[0]?.provider
  return items.some((item: { provider: Provider }): boolean => item.provider !== first)
}
