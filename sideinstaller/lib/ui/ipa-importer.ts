import { useEffect, useObservable } from "scripting"
import { t } from "../i18n"
import { extractIpaIcon } from "../icons"
import {
  ArchiveTransferError, addressHost, parseArchiveAddress, startArchiveTransfer,
  type ArchiveProgress, type ArchiveTransfer, type DownloadedArchive,
} from "../ipa-download"
import type { IpaSignature } from "../presigned"
import { importedArchivePath } from "../util"
import type { PresignedImport } from "../engine"
import { engine, useLiveTick } from "./engine"
import { afterDismissal } from "./run-presenter"

export interface ReadyIpa extends DownloadedArchive {
  icon: string | null
  signature: IpaSignature | null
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

interface SharedIpa {
  path: string
  name: string
}

function sharedIpaAmong(rawPaths: string[]): SharedIpa | null {
  for (const raw of rawPaths) {
    const path = raw.replace(/^file:\/\//i, "")
    let decoded = path
    if (path !== raw) {
      try {
        decoded = decodeURIComponent(path)
      } catch {
        decoded = path
      }
    }
    if (/\.ipa$/i.test(decoded)) return { path: decoded, name: decoded.split("/").pop() ?? "" }
  }
  return null
}

/** Whether to install it as it is. Undefined when the person backed out. */
async function askHowToInstall(signature: IpaSignature | null): Promise<PresignedImport | null | undefined> {
  if (signature === null) return null
  const { presignedKindFor, presignedPrompt, loadPresignedChoice } = await import("../presigned")
  const kind = presignedKindFor(signature, engine.installDevice)
  if (kind === null) return null
  const prompt = presignedPrompt(kind, loadPresignedChoice())
  if (prompt === "install") return { kind, signature }
  if (prompt === "resign") return null
  if (kind === "store") {
    const agreed: boolean = await Dialog.confirm({
      title: t("install.store.title"), message: t("install.store.message"), confirmLabel: t("install.presigned.install"),
    })
    return agreed ? { kind, signature } : undefined
  }
  const picked = await Dialog.actionSheet({
    title: t("install.presigned.title"),
    message: t("install.presigned.message", { date: signature.profile?.expirationDate?.toLocaleDateString() ?? "?" }),
    actions: [{ label: t("install.presigned.install") }, { label: t("install.presigned.resign") }],
  })
  if (picked === 0) return { kind, signature }
  return picked === 1 ? null : undefined
}

class IpaImporter {
  private readonly listeners = new Set<() => void>()
  private transfer: ArchiveTransfer | null = null
  private busy = false
  private handedOver = false
  private chosen: ReadyIpa | null = null
  private presented = false
  download: IpaDownload | null = null
  failure: string | null = null

  get isPanelOpen(): boolean {
    return this.presented
  }

  closePanel(): void {
    this.transfer?.cancel()
    if (!this.presented) return
    this.presented = false
    this.failure = null
    if (!this.handedOver) this.discardChosen()
    this.notify()
  }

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

  async adoptShared(rawPaths: string[]): Promise<boolean> {
    let adopted = false
    await this.exclusively(async () => {
      const shared = sharedIpaAmong(rawPaths)
      if (shared === null) {
        await Dialog.alert(t("install.importWrongExtension", { name: (rawPaths[0] ?? "").split("/").pop() ?? "" }))
        return
      }
      const copy: string = importedArchivePath(Date.now())
      await FileManager.copyFile(shared.path, copy)
      const bytes: number = FileManager.statSync(copy).size
      if (bytes <= 0) {
        FileManager.removeSync(copy)
        await Dialog.alert(t("install.importInvalid"))
        return
      }
      await this.accept({ path: copy, bytes, name: shared.name })
      adopted = true
    })
    return adopted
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
      await afterDismissal()
      const host: string = addressHost(address)
      this.download = { host, bytes: 0, fraction: null }
      this.transfer = startArchiveTransfer(address, importedArchivePath(Date.now()), progress => {
        if (this.download === null) return
        this.download = { host, ...progress }
        this.notify()
      })
      this.showPanel()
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

  async handOver(): Promise<boolean> {
    let accepted = false
    await this.exclusively(async () => {
      const { ready } = this
      if (ready === null) return
      const presigned = await askHowToInstall(ready.signature)
      if (presigned === undefined || engine.inRun || engine.installBlocked || !this.presented) return
      this.give(ready, presigned)
      accepted = true
    })
    return accepted
  }

  private give({ path, bytes, name, icon }: ReadyIpa, presigned: PresignedImport | null): void {
    engine.chooseImport()
    engine.setImportedIpa({ path, bytes }, name, icon, presigned)
    this.handedOver = true
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private async accept(archive: DownloadedArchive): Promise<void> {
    let icon: string | null = null
    let signature: IpaSignature | null = null
    try {
      icon = (await extractIpaIcon(archive.path))?.path ?? null
      const { inspectIpaSignature } = await import("../presigned")
      signature = await inspectIpaSignature(archive.path)
    } catch (error) {
      if (FileManager.existsSync(archive.path)) FileManager.removeSync(archive.path)
      throw error
    }
    if (!this.handedOver) this.discardChosen()
    this.chosen = { ...archive, icon, signature }
    this.handedOver = false
    this.showPanel()
  }

  private discardChosen(): void {
    const path: string | undefined = this.chosen?.path
    this.chosen = null
    if (path !== undefined && FileManager.existsSync(path)) FileManager.removeSync(path)
  }

  private showPanel(): void {
    this.failure = null
    this.presented = true
    this.notify()
  }

  private async report(error: unknown): Promise<void> {
    if (error instanceof ArchiveTransferError && error.problem === "cancelled") {
      this.closePanel()
      return
    }
    if (!this.presented) {
      await Dialog.alert(messageOf(error))
      return
    }
    this.failure = messageOf(error)
    this.notify()
  }

  private async exclusively(work: () => Promise<void>): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      await work()
    } catch (error) {
      await this.report(error)
    } finally {
      this.busy = false
    }
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

export const ipaImporter = new IpaImporter()

export async function adoptSharedIpa(paths: string[]): Promise<boolean> {
  return ipaImporter.adoptShared(paths)
}

export function useIpaImporter(): void {
  useLiveTick()
  const tick = useObservable(0)
  useEffect(() => ipaImporter.subscribe(() => tick.setValue((tick.value ?? 0) + 1)), [])
  void tick.value
}
