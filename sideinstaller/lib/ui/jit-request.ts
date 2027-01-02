import { t } from "../i18n"
import type { JitRequest } from "../main-session"
import { engine } from "./engine"

export function adoptJitRequest({ identifier, pid }: JitRequest): boolean {
  const installed = engine.installedApps.some(record => record.identifier === identifier)
  if (installed && engine.canEnableJIT(identifier)) {
    void engine.enableJIT(identifier, pid === null ? { terminateExisting: true } : { pid })
    return true
  }
  const reason = t(installed ? "jitRequest.busy" : "jitRequest.notInstalled")
  engine.say("jitRequest.refused", { reason }, "warn")
  void Dialog.alert({ title: t("settings.jitAddOn"), message: reason })
  return false
}
