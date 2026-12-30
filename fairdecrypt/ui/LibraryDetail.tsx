import { useState } from "scripting"
import { DecryptView, type ActionSpec } from "./DecryptView"
import { t } from "./i18n"
import { useMeta } from "./parts"
import { filesLocation, formatSize, patchEngineOf, patchedOutputPath, platformLabel, versionLine, type IpaFile } from "./store"
import { useDecrypt } from "./useDecrypt"

export function LibraryDetail({ file }: { file: IpaFile }) {
  const meta = useMeta(file)
  const run = useDecrypt()
  const [output, setOutput] = useState<string | null>(null)

  const engine = patchEngineOf(meta)
  const isPatched = /-patched\.ipa$/i.test(file.fileName)
  const canPatch = engine !== null && !isPatched
  const patchedPath = meta ? patchedOutputPath(meta) : null
  const hasPatched = patchedPath !== null && FileManager.existsSync(patchedPath)

  const resting = run.phase === "idle" || run.phase === "done"
  const phase = resting ? "done" : run.phase
  const sharePath = run.phase === "done" ? output : file.path

  function patch(): void {
    if (!patchedPath || !engine) return
    setOutput(patchedPath)
    void run.start(file.path, patchedPath, { decrypt: false, patch: engine }).catch(() => undefined)
  }

  function share(path: string, kind: "primary" | "secondary"): ActionSpec {
    return { key: "share", title: t("common.share"), systemImage: "square.and.arrow.up", kind, action: () => void ShareSheet.present([path]) }
  }

  function actions(): ActionSpec[] {
    if (!meta) return []
    if (canPatch && !hasPatched && run.phase !== "done") {
      return [
        { key: "patch", title: t("action.patch"), systemImage: "wrench.and.screwdriver.fill", kind: "primary", action: patch },
        share(file.path, "secondary"),
      ]
    }
    return [share(sharePath ?? file.path, "primary")]
  }

  return (
    <DecryptView
      name={meta?.name ?? file.fileName.replace(/\.ipa$/i, "")}
      facts={versionLine(meta)}
      size={formatSize(file.bytes)}
      iconPath={meta?.iconPath ?? null}
      tag={platformLabel(meta)}
      encrypted={false}
      phase={phase}
      steps={run.steps}
      reached={resting ? run.steps.length - 1 : run.reached}
      fraction={resting ? 1 : run.fraction}
      elapsed={run.elapsed}
      timed={!resting}
      caption={run.caption ?? meta?.bundleId ?? " "}
      savedTo={sharePath ? filesLocation(sharePath) : ""}
      savedToShort={sharePath ? filesLocation(sharePath, true) : ""}
      cancelling={run.cancelling}
      actions={actions()}
      onCancel={run.cancel}
    />
  )
}
