import { useEffect, useObservable } from "scripting"
import { t } from "../i18n"
import { extractIpaIcon } from "../icons"
import {
  ArchiveTransferError, addressHost, parseArchiveAddress, startArchiveTransfer,
  type ArchiveProgress, type ArchiveTransfer, type DownloadedArchive,
} from "../ipa-download"
import { importedArchivePath } from "../util"
import { engine, useLiveTick } from "./engine"

export interface ReadyIpa extends DownloadedArchive {
  icon: string | null
}

export interface IpaDownload extends ArchiveProgress {
  host: string
}

function messageOf(error: unknown): string {
  if (error instanceof ArchiveTransferError) {
    if (error.problem === "http") return t("install.downloadFailed", { status: error.status })
    if (error.problem === "notArchive") return t("install.importNotArchive")
  }
  return t("install.importFailed", { message: error instanceof Error ? error.message : String(error) })
}

class IpaImporter {
  private readonly listeners = new Set<() => void>()
  private transfer: ArchiveTransfer | null = null
  private busy = false
  private handedOver = false
  private chosen: ReadyIpa | null = null
  download: IpaDownload | null = null

  get ready(): ReadyIpa | null {
    return this.handedOver && !engine.hasImportedIpa ? null : this.chosen
  }

  async pickFile(): Promise<void> {
    await this.exclusively(async () => {
      const [path] = await DocumentPicker.pickFiles({ types: ["public.data"], allowsMultipleSelection: false })
      if (path === undefined) return
      const name: string = path.split("/").pop() ?? ""
      if (!/\.ipa$/i.test(name)) {
        await Dialog.alert(t("install.importWrongExtension", { name }))
        return
      }
      const copy: string = importedArchivePath(Date.now())
      await FileManager.copyFile(path, copy)
      const bytes: number = FileManager.statSync(copy).size
      if (bytes <= 0) {
        FileManager.removeSync(copy)
        await Dialog.alert(t("install.importInvalid"))
        return
      }
      await this.accept({ path: copy, bytes, name })
    })
  }

  async enterAddress(): Promise<void> {
    await this.exclusively(async () => {
      const input: string | null | undefined = await Dialog.prompt({ title: t("sources.enterURL"), keyboardType: "URL" })
      if (typeof input !== "string" || input.trim().length === 0) return
      const address: string | null = parseArchiveAddress(input)
      if (address === null) {
        await Dialog.alert(t("sources.error.invalidURL"))
        return
      }
      const host: string = addressHost(address)
      this.download = { host, bytes: 0, fraction: null }
      this.transfer = startArchiveTransfer(address, importedArchivePath(Date.now()), progress => {
        if (this.download === null) return
        this.download = { host, ...progress }
        this.notify()
      })
      this.notify()
      try {
        await this.accept(await this.transfer.finished)
      } finally {
        this.transfer = null
        this.download = null
        this.notify()
      }
    })
  }

  cancelDownload(): void {
    this.transfer?.cancel()
  }

  handOver(): boolean {
    if (this.ready === null) return false
    const { path, bytes, name, icon } = this.ready
    engine.setInstallSource("import")
    engine.setImportedIpa({ path, bytes }, name, icon)
    this.handedOver = true
    return true
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private async accept(archive: DownloadedArchive): Promise<void> {
    const icon: string | null = (await extractIpaIcon(archive.path))?.path ?? null
    const previous: ReadyIpa | null = this.chosen
    this.chosen = { ...archive, icon }
    if (previous !== null && !this.handedOver && FileManager.existsSync(previous.path)) FileManager.removeSync(previous.path)
    this.handedOver = false
    this.notify()
  }

  private async exclusively(work: () => Promise<void>): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      await work()
    } catch (error) {
      if (!(error instanceof ArchiveTransferError && error.problem === "cancelled")) await Dialog.alert(messageOf(error))
    } finally {
      this.busy = false
    }
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

export const ipaImporter = new IpaImporter()

export function useIpaImporter(): void {
  useLiveTick()
  const tick = useObservable(0)
  useEffect(() => ipaImporter.subscribe(() => tick.setValue((tick.value ?? 0) + 1)), [])
  void tick.value
}
