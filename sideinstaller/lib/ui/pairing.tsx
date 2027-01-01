import { Button, HStack, List, Picker, Rectangle, Section, Spacer, Text, TextField, useObservable, useEffect, type VirtualNode } from "scripting"
import { DEFAULT_DEVICE_HOST, isValidHost, loadConnectionSettings, normalizeHost, setDeviceHost } from "../connection"
import { t } from "../i18n"
import type { PairingExportFormat } from "../rpp"
import type { Bytes } from "../util"
import { SETTLE } from "./design"
import { engine, useLiveTick } from "./engine"
import { useTvSections } from "./apple-tv"
import { ValueRow, WorkingRow } from "./list-rows"
import { RunBar } from "./run-screen"

function readPickedBytes(path: string): Bytes {
  const raw: any = FileManager.readAsBytesSync(path)
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer)
}

async function importRecord(clipboard: boolean): Promise<void> {
  try {
    const input = clipboard ? await Pasteboard.getString() : null
    const files = clipboard ? [] : await DocumentPicker.pickFiles({ types: ["public.data", "public.item"], allowsMultipleSelection: false })
    if (clipboard ? !input : files.length === 0) return
    const bytes: Bytes | string = clipboard
      ? input!
      : readPickedBytes(files[0])
    if (engine.hasPairingRecord && !await Dialog.confirm({
      title: t("pairing.replaceTitle"), message: t("pairing.replaceMessage"),
      confirmLabel: t("pairing.replaceConfirm"),
    })) return
    await engine.importPairingRecord(bytes)
    await Dialog.alert(t("pairing.imported"))
  } catch (error) {
    await Dialog.alert(t("pairing.importFailed", { message: error instanceof Error ? error.message : String(error) }))
  }
}

async function updateRemoteRecord(bytes: Bytes): Promise<string> {
  try {
    await engine.importPairingRecord(bytes)
    return t("pairing.importedBoth")
  } catch (error) {
    return t("pairing.importedLockdownOnly", { message: error instanceof Error ? error.message : String(error) })
  }
}

async function importLockdownFile(): Promise<void> {
  try {
    const files = await DocumentPicker.pickFiles({ types: ["public.data", "public.item"], allowsMultipleSelection: false })
    if (files.length === 0) return
    const bytes = readPickedBytes(files[0])
    if (engine.pairedDevice !== null && !await Dialog.confirm({
      title: t("pairing.replaceTitle"), message: t("pairing.replaceMessage"),
      confirmLabel: t("pairing.replaceConfirm"),
    })) return
    const { includesRemotePairing } = engine.importLockdownRecord(bytes)
    const updatesRemote: boolean = includesRemotePairing && await Dialog.confirm({
      title: t("pairing.compositeTitle"), message: t("pairing.compositeMessage"),
      confirmLabel: t("pairing.compositeConfirm"),
    })
    await Dialog.alert(updatesRemote ? await updateRemoteRecord(bytes) : t("pairing.importedLockdown"))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const invalid = /lockdown pairing file/.test(message)
    await Dialog.alert(t("pairing.importFailed", { message: invalid ? t("pairing.lockdownInvalid") : message }))
  }
}

async function removeLockdownFile(): Promise<void> {
  if (!await Dialog.confirm({
    title: t("pairing.removeTitle"),
    message: t("pairing.removeMessage"),
    confirmLabel: t("pairing.removeConfirm"),
  })) return
  engine.removeLockdownRecord()
}

async function exportFile(): Promise<void> {
  const lockdown = engine.pairingMode === "lockdown"
  const choices: { label: string, format: PairingExportFormat }[] = lockdown
    ? [{ label: "XML plist", format: "xml" }, { label: "Binary plist", format: "binary" }]
    : [{ label: "XML plist", format: "xml" }, { label: "Binary plist", format: "binary" }, { label: "JSON", format: "json" }]
  const choice = await Dialog.actionSheet({
    title: t("pairing.export"),
    actions: choices.map(option => ({ label: option.label })),
  })
  if (typeof choice !== "number" || choice < 0 || choice >= choices.length) return
  const format = choices[choice].format
  const output = lockdown
    ? engine.lockdownExport(format === "json" ? "xml" : format)
    : engine.pairingExport(format)
  if (output === null) return
  try {
    const data = typeof output === "string" ? Data.fromString(output) : Data.fromUint8Array(output)
    if (data === null) throw new Error("Could not encode pairing record")
    const name = lockdown
      ? "Signet-lockdown.plist"
      : `Signet-pairing.${format === "json" ? "json" : "mobiledevicepairing"}`
    await DocumentPicker.exportFiles({ files: [{ data, name }] })
  } catch (error) {
    await Dialog.alert(t("pairing.exportFailed", { message: error instanceof Error ? error.message : String(error) }))
  }
}

async function exportClipboard(): Promise<void> {
  try {
    const output = engine.pairingMode === "lockdown" ? engine.lockdownExport("xml") : engine.pairingExport("xml")
    if (typeof output === "string") await Pasteboard.setString(output)
  } catch (error) {
    await Dialog.alert(t("pairing.exportFailed", { message: error instanceof Error ? error.message : String(error) }))
  }
}

export function PairingPage() {
  const segment = useObservable<"local" | "appleTv">("local")
  const current = segment.value === "appleTv" ? "appleTv" : "local"
  const tv = useTvSections()
  const local = useLocalPairingSections()
  return (
    <List
      navigationTitle={t("tool.pairing")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
      sheet={current === "appleTv" ? tv.sheet : undefined}
    >
      <Section>
        <Picker
          title={t("tool.pairing")}
          value={current}
          onChanged={(value: unknown) => segment.setValue(value === "appleTv" ? "appleTv" : "local")}
          pickerStyle="segmented"
          listRowBackground={<Rectangle fill="clear" />}
          listRowInsets={0}
        >
          <Text tag="local">{t("pairing.segment.local")}</Text>
          <Text tag="appleTv">{t("pairing.segment.appleTv")}</Text>
        </Picker>
      </Section>
      {current === "appleTv" ? tv.sections : local}
    </List>
  )
}

interface PairingAction {
  key: string
  systemImage: string
  title: string
  run: () => void
  destructive?: boolean
}

function pairingActions(lockdown: boolean, exists: boolean): PairingAction[] {
  const exports: PairingAction[] = exists
    ? [
      { key: "export", systemImage: "square.and.arrow.up", title: t("pairing.export"), run: () => { void exportFile() } },
      { key: "exportClipboard", systemImage: "doc.on.doc", title: t("pairing.exportClipboard"), run: () => { void exportClipboard() } },
    ]
    : []
  if (!lockdown) {
    return [
      { key: "importFile", systemImage: "square.and.arrow.down", title: t("pairing.importFile"), run: () => { void importRecord(false) } },
      { key: "importClipboard", systemImage: "doc.on.clipboard", title: t("pairing.importClipboard"), run: () => { void importRecord(true) } },
      ...exports,
    ]
  }
  return [
    { key: "importLockdown", systemImage: "square.and.arrow.down", title: t("pairing.importLockdown"), run: () => { void importLockdownFile() } },
    ...exports,
    ...(exists
      ? [{ key: "removeLockdown", systemImage: "trash", title: t("pairing.removeLockdown"), run: () => { void removeLockdownFile() }, destructive: true }]
      : []),
  ]
}

export function ReflectionHostRows({ host, draft, editing, busy, onBeginEdit, onDraftChange, onCommit, onRestore }: {
  host: string
  draft: string
  editing: boolean
  busy: boolean
  onBeginEdit: () => void
  onDraftChange: (value: string) => void
  onCommit: () => void
  onRestore: () => void
}) {
  return (
    <>
      {editing
        ? (
          <HStack spacing={12}>
            <Text foregroundStyle="label" lineLimit={1}>{t("pairing.reflection.host")}</Text>
            <TextField
              title=""
              value={draft}
              keyboardType="numbersAndPunctuation"
              multilineTextAlignment="trailing"
              fontDesign="monospaced"
              autocorrectionDisabled
              textInputAutocapitalization="never"
              foregroundStyle={isValidHost(draft) ? "label" : "systemRed"}
              autofocus
              disabled={busy}
              onChanged={(value: string) => onDraftChange(value.replace(/[^0-9.]/g, ""))}
              onBlur={onCommit}
              onSubmit={onCommit}
            />
          </HStack>
        )
        : (
          <Button action={onBeginEdit} disabled={busy}>
            <HStack spacing={12} contentShape="rect">
              <Text foregroundStyle="label" lineLimit={1}>{t("pairing.reflection.host")}</Text>
              <Spacer />
              <Text monospacedDigit foregroundStyle="secondaryLabel" lineLimit={1}>{host}</Text>
            </HStack>
          </Button>
        )}
      {host !== DEFAULT_DEVICE_HOST
        ? <Button title={t("pairing.reflection.restore", { address: DEFAULT_DEVICE_HOST })} action={onRestore} disabled={busy} />
        : null}
    </>
  )
}

function useLocalPairingSections(): VirtualNode {
  useLiveTick()
  const pressed = useObservable(false)
  const host = useObservable<string>(() => loadConnectionSettings().host)
  const draft = useObservable<string>(() => loadConnectionSettings().host)
  const editing = useObservable(false)
  const mode = engine.pairingMode
  const lockdown = mode === "lockdown"
  const device = engine.pairedDevice
  const exists = lockdown ? device !== null : engine.hasPairingRecord
  const generating = engine.stateOf("pair") === "running"
  const cancelled = engine.failureKeyOf("pair") === "step.pair.cancelled"
  const failed = engine.stateOf("pair") === "failed" && !cancelled
  const finishedHere = pressed.value === true && !generating
  const busy = engine.isRunning
  const status = lockdown
    ? t(exists ? "pairing.lockdownReady" : "pairing.lockdownNone")
    : t(exists ? "pairing.fileReady" : "pairing.fileNone")
  const currentHost = host.value ?? DEFAULT_DEVICE_HOST
  const draftHost = draft.value ?? currentHost

  useEffect(() => {
    if (!busy || editing.value !== true) return
    editing.setValue(false)
    draft.setValue(currentHost)
  }, [busy])

  const beginEdit = (): void => {
    if (busy) return
    draft.setValue(currentHost)
    withAnimation(SETTLE, () => editing.setValue(true))
  }
  const commitDraft = (): void => {
    if (editing.value !== true) return
    editing.setValue(false)
    const text = draft.value ?? currentHost
    if (busy) {
      draft.setValue(currentHost)
      return
    }
    if (setDeviceHost(text)) {
      const next = normalizeHost(text)
      withAnimation(SETTLE, () => {
        host.setValue(next)
        draft.setValue(next)
      })
    } else {
      draft.setValue(currentHost)
    }
  }
  const restoreHost = (): void => {
    if (busy) return
    editing.setValue(false)
    setDeviceHost(DEFAULT_DEVICE_HOST)
    withAnimation(SETTLE, () => {
      host.setValue(DEFAULT_DEVICE_HOST)
      draft.setValue(DEFAULT_DEVICE_HOST)
    })
  }

  const generate = (): void => {
    if (busy) return
    pressed.setValue(true)
    void engine.runStep("pair", true)
  }

  return (
    <>
      <Section>
        <ValueRow title={device?.name ?? t("pairing.segment.local")} value={status} warn={!exists} />
        <Picker
          title={t("pairing.file")}
          value={mode}
          onChanged={(value: unknown) => engine.setPairingMode(value === "lockdown" ? "lockdown" : "rp")}
          disabled={busy}
        >
          <Text tag="rp">{t("pairing.mode.rp")}</Text>
          <Text tag="lockdown">{t("pairing.mode.lockdown")}</Text>
        </Picker>
        {lockdown
          ? null
          : (
            <ReflectionHostRows
              host={currentHost}
              draft={draftHost}
              editing={editing.value === true}
              busy={busy}
              onBeginEdit={beginEdit}
              onDraftChange={value => draft.setValue(value)}
              onCommit={commitDraft}
              onRestore={restoreHost}
            />
          )}
      </Section>
      {lockdown
        ? null
        : (
          <Section>
            {generating
              ? <WorkingRow title={t("pairing.generating")} />
              : <Button title={t(exists ? "pairing.regenerate" : "pairing.generate")} action={generate} disabled={busy} />}
            {generating
              ? <Button title={t("button.cancel")} role="destructive" action={() => engine.cancelPairing()} />
              : null}
            {finishedHere && failed
              ? <Text font="subheadline" foregroundStyle="systemRed" multilineTextAlignment="leading">{engine.detailOf("pair")}</Text>
              : null}
          </Section>
        )}
      <Section>
        {pairingActions(lockdown, exists).map(action => (
          <Button
            key={action.key}
            title={action.title}
            systemImage={action.systemImage}
            role={action.destructive === true ? "destructive" : undefined}
            action={action.run}
            disabled={busy}
          />
        ))}
      </Section>
    </>
  )
}
