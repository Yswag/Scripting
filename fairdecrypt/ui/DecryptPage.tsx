import { Navigation, NavigationStack, useEffect, useState } from "scripting"
import { DecryptCancelled, type DecryptResult } from "../lib/ipa"
import type { DecryptJob } from "../lib/service"
import { DecryptView, type ActionSpec } from "./DecryptView"
import { t } from "./i18n"
import { useMeta } from "./parts"
import { filesLocation, formatSize, patchEngineOf, platformLabel, statFile, versionLine, type IpaFile } from "./store"
import { useDecrypt } from "./useDecrypt"

interface Settle {
  resolve: (result: DecryptResult) => void
  reject: (error: unknown) => void
}

function DecryptPage({ job, settle }: { job: DecryptJob; settle: Settle }) {
  const dismiss = Navigation.useDismiss()
  const [file] = useState<IpaFile>(() => statFile(job.ipa))
  const meta = useMeta(file)
  const run = useDecrypt("prepare")
  const [output, setOutput] = useState<string>(job.output)

  const patchedPath = job.output.replace(/(?:-decrypted)?\.ipa$/i, "-patched.ipa")
  const engine = patchEngineOf(meta)
  const canPatch = engine !== null

  useEffect(() => {
    run.start(job.ipa, job.output).then(settle.resolve, error => {
      settle.reject(error)
      if (error instanceof DecryptCancelled) dismiss()
    })
  }, [])

  function patch(): void {
    if (!engine) return
    setOutput(patchedPath)
    void run.start(job.output, patchedPath, { decrypt: false, patch: engine }).catch(() => undefined)
  }

  function share(path: string, kind: "primary" | "secondary"): ActionSpec {
    return { key: "share", title: t("common.share"), systemImage: "square.and.arrow.up", kind, action: () => void ShareSheet.present([path]) }
  }

  function actions(): ActionSpec[] {
    if (run.phase !== "done") return []
    if (canPatch && output === job.output) {
      return [
        { key: "patch", title: t("action.patch"), systemImage: "wrench.and.screwdriver.fill", kind: "primary", action: patch },
        share(output, "secondary"),
      ]
    }
    return [share(output, "primary")]
  }

  return (
    <NavigationStack>
      <DecryptView
        name={meta?.name ?? file.fileName.replace(/\.ipa$/i, "")}
        facts={versionLine(meta)}
        size={formatSize(file.bytes)}
        iconPath={meta?.iconPath ?? null}
        tag={platformLabel(meta)}
        encrypted={meta?.encrypted ?? null}
        phase={run.phase}
        steps={run.steps}
        reached={run.reached}
        fraction={run.fraction}
        elapsed={run.elapsed}
        timed
        caption={run.caption ?? " "}
        savedTo={filesLocation(output)}
        savedToShort={filesLocation(output, true)}
        cancelling={run.cancelling}
        actions={actions()}
        onCancel={run.cancel}
        onClose={dismiss}
      />
    </NavigationStack>
  )
}

export function presentDecrypt(job: DecryptJob): Promise<DecryptResult> {
  return new Promise<DecryptResult>((resolve, reject) => {
    let settled = false
    const settle: Settle = {
      resolve: result => {
        if (settled) return
        settled = true
        resolve(result)
      },
      reject: error => {
        if (settled) return
        settled = true
        reject(error)
      },
    }
    Navigation.present({
      element: <DecryptPage job={job} settle={settle} />,
      modalPresentationStyle: "pageSheet",
      isModalInPresentation: true,
    }).then(() => settle.reject(new DecryptCancelled()), settle.reject)
  })
}
