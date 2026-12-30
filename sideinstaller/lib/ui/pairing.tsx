import { Button, HStack, Image, Picker, ScrollView, Spacer, Text, VStack, useObservable } from "scripting"
import { t } from "../i18n"
import type { PairingExportFormat } from "../rpp"
import type { Bytes } from "../util"
import { Caption, Hairline, MARGIN, WideButton, type Palette } from "./design"
import { engine, useLiveTick } from "./engine"
import { AppleTvSection } from "./apple-tv"

const NEUTRAL: Palette = { fill: "label", onFill: "systemBackground", text: "label" }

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

function ActionRow({ systemImage, title, disabled, action }: { systemImage: string, title: string, disabled: boolean, action: () => void }) {
  return (
    <Button action={action} buttonStyle="plain" disabled={disabled}>
      <HStack spacing={14} padding={{ vertical: 16 }} contentShape="rect" opacity={disabled ? 0.35 : 1}>
        <Image systemName={systemImage} font="body" fontWeight="medium" foregroundStyle="secondaryLabel" frame={{ width: 24 }} />
        <Text font="body" foregroundStyle="label">{title}</Text>
        <Spacer />
      </HStack>
    </Button>
  )
}

export function PairingPage() {
  const segment = useObservable<"local" | "appleTv">("local")
  const current = segment.value === "appleTv" ? "appleTv" : "local"
  return (
    <ScrollView navigationTitle="" navigationBarTitleDisplayMode="inline">
      <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN, bottom: 40 }}>
        <Caption>{t("tool.pairing")}</Caption>
        <VStack padding={{ top: 12, bottom: 24 }}>
          <Picker
            title={t("tool.pairing")}
            value={current}
            onChanged={(value: unknown) => segment.setValue(value === "appleTv" ? "appleTv" : "local")}
            pickerStyle="segmented"
            frame={{ maxWidth: "infinity" }}
          >
            <Text tag="local">{t("pairing.segment.local")}</Text>
            <Text tag="appleTv">{t("pairing.segment.appleTv")}</Text>
          </Picker>
        </VStack>
        {current === "appleTv" ? <AppleTvSection /> : <LocalPairing />}
      </VStack>
    </ScrollView>
  )
}

function LocalPairing() {
  useLiveTick()
  const pressed = useObservable(false)
  const mode = engine.pairingMode
  const lockdown = mode === "lockdown"
  const device = engine.pairedDevice
  const exists = lockdown ? device !== null : engine.hasPairingRecord
  const generating = engine.stateOf("pair") === "running"
  const cancelled = engine.failureKeyOf("pair") === "step.pair.cancelled"
  const failed = engine.stateOf("pair") === "failed" && !cancelled
  const finishedHere = pressed.value === true && !generating
  const busy = engine.isRunning

  const generate = () => {
    if (busy) return
    pressed.setValue(true)
    void engine.runStep("pair", true)
  }

  const actions = lockdown
    ? [
      { key: "importLockdown", systemImage: "square.and.arrow.down", title: t("pairing.importLockdown"), run: () => { void importLockdownFile() }, shown: true },
      { key: "exportLockdown", systemImage: "square.and.arrow.up", title: t("pairing.export"), run: () => { void exportFile() }, shown: exists },
      { key: "exportLockdownClipboard", systemImage: "doc.on.doc", title: t("pairing.exportClipboard"), run: () => { void exportClipboard() }, shown: exists },
      { key: "removeLockdown", systemImage: "trash", title: t("pairing.removeLockdown"), run: () => { void removeLockdownFile() }, shown: exists },
    ].filter(action => action.shown)
    : [
      { key: "importFile", systemImage: "square.and.arrow.down", title: t("pairing.importFile"), run: () => { void importRecord(false) }, shown: true },
      { key: "importClipboard", systemImage: "doc.on.clipboard", title: t("pairing.importClipboard"), run: () => { void importRecord(true) }, shown: true },
      { key: "export", systemImage: "square.and.arrow.up", title: t("pairing.export"), run: () => { void exportFile() }, shown: exists },
      { key: "exportClipboard", systemImage: "doc.on.doc", title: t("pairing.exportClipboard"), run: () => { void exportClipboard() }, shown: exists },
    ].filter(action => action.shown)

  return (
    <>
      <Text font={42} fontWeight="bold" kerning={-1.2} lineLimit={1} minScaleFactor={0.6}>
        {device?.name ?? t("tool.pairing")}
      </Text>
        <Text font={42} fontWeight="bold" kerning={-1.2} lineLimit={1} minScaleFactor={0.6} foregroundStyle={exists ? "tertiaryLabel" : "systemOrange"} padding={{ bottom: 16 }}>
          {lockdown
            ? exists ? t("pairing.lockdownReady") : t("pairing.lockdownNone")
            : generating ? t("pairing.generating") : exists ? t("pairing.fileReady") : t("pairing.fileNone")}
        </Text>
        <VStack alignment="leading" spacing={0} padding={{ bottom: 24 }}>
          <Picker
            title=""
            value={mode}
            onChanged={(value: unknown) => engine.setPairingMode(value === "lockdown" ? "lockdown" : "rp")}
            pickerStyle="segmented"
            disabled={busy}
            frame={{ maxWidth: "infinity" }}
          >
            <Text tag="rp">{t("pairing.mode.rp")}</Text>
            <Text tag="lockdown">{t("pairing.mode.lockdown")}</Text>
          </Picker>
        </VStack>
        {lockdown
          ? null
          : (
            <>
              <WideButton
                title={generating ? t("pairing.generating") : exists ? t("pairing.regenerate") : t("pairing.generate")}
                palette={NEUTRAL}
                busy={generating}
                disabled={busy}
                action={generate}
              />
              {generating
                ? (
                  <Button action={() => engine.cancelPairing()} buttonStyle="plain">
                    <Text font="body" fontWeight="semibold" foregroundStyle="systemRed" frame={{ maxWidth: "infinity" }} padding={{ vertical: 14 }}>
                      {t("button.cancel")}
                    </Text>
                  </Button>
                )
                : null}
              {finishedHere && failed
                ? <Text font="footnote" foregroundStyle="systemRed" multilineTextAlignment="leading" padding={{ top: 14 }}>{engine.detailOf("pair")}</Text>
                : null}
            </>
          )}
        <VStack spacing={0} padding={{ top: lockdown ? 0 : 28 }}>
          <Hairline />
          {actions.map((action, index) => (
            <VStack key={action.key} spacing={0}>
              {index > 0 ? <Hairline /> : null}
              <ActionRow systemImage={action.systemImage} title={action.title} disabled={busy} action={action.run} />
            </VStack>
          ))}
          <Hairline />
        </VStack>
    </>
  )
}
