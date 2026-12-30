import { useState } from "scripting"
import { DecryptView, type ActionSpec } from "./DecryptView"
import { t } from "./i18n"
import { useMeta } from "./parts"
import { filesLocation, formatSize, outputPath, patchEngineOf, patchedOutputPath, platformLabel, versionLine, type IpaFile } from "./store"
import { useDecrypt, type Pipeline } from "./useDecrypt"

export function SourceDetail({ file, onAppear, onClose }: { file: IpaFile; onAppear?: () => void; onClose?: () => void }) {
  const meta = useMeta(file)
  const run = useDecrypt()
  const [output, setOutput] = useState<string | null>(null)

  const engine = patchEngineOf(meta)
  const encrypted = meta?.encrypted === true
  const decryptedPath = meta ? outputPath(meta) : null
  const patchedPath = meta ? patchedOutputPath(meta) : null
  const hasDecrypted = decryptedPath !== null && FileManager.existsSync(decryptedPath)
  const hasPatched = patchedPath !== null && FileManager.existsSync(patchedPath)

  const idleProduct = run.phase === "idle" ? (hasPatched ? patchedPath : hasDecrypted ? decryptedPath : null) : null
  const phase = idleProduct ? "done" : run.phase
  const sharePath = run.phase === "done" ? output : idleProduct

  function launch(input: string, target: string, pipeline: Pipeline): void {
    setOutput(target)
    void run.start(input, target, pipeline).catch(() => undefined)
  }

  function share(path: string, kind: "primary" | "secondary"): ActionSpec {
    return { key: "share", title: t("common.share"), systemImage: "square.and.arrow.up", kind, action: () => void ShareSheet.present([path]) }
  }

  function actions(): ActionSpec[] {
    if (!meta) return []
    const decrypted = outputPath(meta)
    if (!engine) {
      if (FileManager.existsSync(decrypted)) return [share(decrypted, "primary")]
      if (encrypted) return [{ key: "decrypt", title: t("action.decrypt"), systemImage: "lock.open.fill", kind: "primary", action: () => launch(file.path, decrypted, { decrypt: true, patch: null }) }]
      return []
    }
    const patched = patchedOutputPath(meta)
    if (FileManager.existsSync(patched)) return [share(patched, "primary")]
    if (FileManager.existsSync(decrypted)) {
      return [
        { key: "patch", title: t("action.patch"), systemImage: "wrench.and.screwdriver.fill", kind: "primary", action: () => launch(decrypted, patched, { decrypt: false, patch: engine }) },
        share(decrypted, "secondary"),
      ]
    }
    if (encrypted) {
      return [
        { key: "decrypt-patch", title: t("action.decryptPatch"), systemImage: "wrench.and.screwdriver.fill", kind: "primary", action: () => launch(file.path, patched, { decrypt: true, patch: engine }) },
        { key: "decrypt", title: t("action.decrypt"), systemImage: "lock.open.fill", kind: "secondary", action: () => launch(file.path, decrypted, { decrypt: true, patch: null }) },
      ]
    }
    return [{ key: "patch", title: t("action.patch"), systemImage: "wrench.and.screwdriver.fill", kind: "primary", action: () => launch(file.path, patched, { decrypt: false, patch: engine }) }]
  }

  return (
    <DecryptView
      name={meta?.name ?? file.fileName.replace(/\.ipa$/i, "")}
      facts={versionLine(meta)}
      size={formatSize(file.bytes)}
      iconPath={meta?.iconPath ?? null}
      tag={platformLabel(meta)}
      encrypted={meta?.encrypted ?? null}
      phase={phase}
      steps={run.steps}
      reached={idleProduct ? run.steps.length - 1 : run.reached}
      fraction={idleProduct ? 1 : run.fraction}
      elapsed={run.elapsed}
      timed={!idleProduct && run.phase !== "idle"}
      caption={run.caption ?? meta?.bundleId ?? " "}
      savedTo={sharePath ? filesLocation(sharePath) : ""}
      savedToShort={sharePath ? filesLocation(sharePath, true) : ""}
      cancelling={run.cancelling}
      actions={actions()}
      onCancel={run.cancel}
      onAppear={onAppear}
      onClose={onClose}
    />
  )
}
