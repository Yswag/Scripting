export interface PipEvents {
  onAvailable: (available: boolean) => void
  onActive: (active: boolean) => void
  onRestoreRequested: () => void
  onClosed: () => void
  onError: (message: string) => void
}

export interface PipDriver {
  readonly startsAutomatically: boolean
  refresh: () => Promise<void>
  start: () => Promise<void>
  stop: () => void
  dispose: () => void
}
