import { useEffect, useObservable } from "scripting"
import type { SourceTarget } from "../engine"
import { t, subscribeToLocale } from "../i18n"
import {
  SourceDirectory, SourceError, SourceLibrary, fileCache, getHead, getText,
  type SourceApp, type SourceVersion,
} from "../sources"
import { globalStore } from "../util"

export const DIRECTORY_NAME = "ShrubLibrary"

const DIRECTORY_URL = "https://shrublibrary.pages.dev/repos.txt"

let library: SourceLibrary | null = null
let directory: SourceDirectory | null = null

export function sourceLibrary(): SourceLibrary {
  if (library === null) library = new SourceLibrary({ store: globalStore(), cache: fileCache(), getText })
  return library
}

export function provideSourceLibrary(provided: SourceLibrary): void {
  library = provided
}

export function sourceDirectory(): SourceDirectory {
  if (directory === null) directory = new SourceDirectory({ url: DIRECTORY_URL, cache: fileCache(), getText, getHead })
  return directory
}

export function provideSourceDirectory(provided: SourceDirectory): void {
  directory = provided
}

export function useSources(): number {
  const tick = useObservable(0)
  useEffect(() => {
    const bump = () => tick.setValue((tick.value ?? 0) + 1)
    const stop = sourceLibrary().subscribe(bump)
    const stopLocale = subscribeToLocale(bump)
    return () => {
      stop()
      stopLocale()
    }
  }, [])
  return tick.value ?? 0
}

export function sourceErrorText(error: unknown): string {
  if (!(error instanceof SourceError)) return error instanceof Error ? error.message : String(error)
  switch (error.code) {
    case "invalidURL": return t("sources.error.invalidURL")
    case "network": return t("sources.error.network")
    case "http": return t("sources.error.http", { status: error.detail })
    case "duplicate": return t("sources.error.duplicate")
    default: return t("sources.error.notSource")
  }
}

export function targetOf(app: SourceApp, version: SourceVersion): SourceTarget {
  const target: SourceTarget = { name: app.name, version: version.version, url: version.downloadURL }
  if (version.sha256 !== undefined) target.sha256 = version.sha256
  if (app.iconURL !== undefined) target.iconURL = app.iconURL
  if (app.tint !== undefined) target.tint = app.tint
  return target
}
