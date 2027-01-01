import { VStack, useEffect, useState, type VirtualNode } from "scripting"

type Component<P> = (props: P) => VirtualNode

export interface LazyComponent<P> {
  (props: P): VirtualNode
  preload(): void
}

export function lazyPage<P extends object>(load: () => Promise<Component<P>>): LazyComponent<P> {
  let loaded: Component<P> | null = null
  let pending: Promise<Component<P>> | null = null
  const ensure = (): Promise<Component<P>> => {
    pending ??= load().then(
      component => {
        loaded = component
        return component
      },
      error => {
        pending = null
        throw error
      },
    )
    return pending
  }
  const Lazy = (props: P): VirtualNode => {
    const [component, setComponent] = useState<Component<P> | null>(() => loaded)
    useEffect(() => {
      if (component !== null) return
      let alive = true
      ensure().then(next => { if (alive) setComponent(() => next) }, () => {})
      return () => { alive = false }
    }, [])
    if (component === null) return <VStack />
    const Page = component
    return <Page {...props} />
  }
  Lazy.preload = (): void => { void ensure().catch(() => {}) }
  return Lazy as LazyComponent<P>
}
