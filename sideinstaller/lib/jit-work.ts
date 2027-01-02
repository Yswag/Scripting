import { refusesDebugger } from "./apps"
import { DdiError, ensureDeveloperImage, type DdiStage } from "./ddi"
import type { Translate, LogLevel } from "./engine-contracts"
import type { TranslationKey } from "./i18n"
import { EnableJITError, enableJIT, scriptForAppName, type EnableStep } from "./jit"
import { InstallationProxy, SERVICES, type DeviceLink } from "./rsd"

const JIT_STAGE: Record<EnableStep, TranslationKey> = {
  launch: "apps.jitStage.launch",
  attach: "apps.jitStage.attach",
  regions: "apps.jitStage.regions",
  detach: "apps.jitStage.detach",
}

const DDI_STAGE: Record<DdiStage, TranslationKey> = {
  check: "apps.ddi.check",
  download: "apps.ddi.download",
  identify: "apps.ddi.identify",
  nonce: "apps.ddi.nonce",
  ticket: "apps.ddi.ticket",
  install: "apps.ddi.install",
  verify: "apps.ddi.verify",
}

export interface JitRunHost {
  say(key: TranslationKey, params?: Record<string, string | number>, level?: LogLevel): void
  sayRaw(text: string, level?: LogLevel): void
  t: Translate
  describe(error: unknown): string
  fail(message: string): void
}

export interface JitRunOptions {
  terminateExisting?: boolean
  pid?: number
}

export interface JitLinkSlot {
  current: DeviceLink | null
}

async function signatureRefusesDebugger(device: DeviceLink, identifier: string): Promise<boolean> {
  const proxy = await InstallationProxy.connect(await device.open(SERVICES.installationProxy), "signet-jit")
  try {
    const info = (await proxy.lookup([identifier]))[identifier]
    return info !== undefined && refusesDebugger(info)
  } finally {
    await proxy.disconnect()
  }
}

export async function runEnableJIT(
  link: JitLinkSlot,
  openLink: () => Promise<DeviceLink>,
  identifier: string,
  name: string,
  host: JitRunHost,
  options: JitRunOptions = {},
): Promise<void> {
  const { say, sayRaw, t, describe, fail } = host
  let device = link.current
  if (device === null) throw new Error("device link is not open")
  try {
    const refused = await signatureRefusesDebugger(device, identifier).catch(error => {
      sayRaw(`get-task-allow: ${describe(error)}`, "warn")
      return false
    })
    if (refused) {
      fail(t("apps.jitNotDebuggable", { name }))
      say("apps.jitNotDebuggable", { name }, "error")
      return
    }

    const image = await ensureDeveloperImage(device, {
      onProgress: (stage, detail) => {
        if (stage === "download" && detail !== undefined) say("apps.ddiDownload", { detail })
        else if (detail !== undefined) say("apps.ddiDetail", { stage: t(DDI_STAGE[stage]), detail })
        else say(DDI_STAGE[stage])
      },
    })
    if (image.installed) say("apps.ddiInstalled", { version: image.version }, "ok")
    else say("apps.ddiReady", { version: image.version }, "ok")

    // The service table was read before the image was there, so it names none of its services.
    if (image.installed) {
      await device.close()
      device = await openLink()
      link.current = device
    }

    const result = await enableJIT(device, {
      bundleIdentifier: identifier,
      terminateExisting: options.terminateExisting,
      pid: options.pid,
      // Which dialect this app speaks; the table is StikDebug's AutoScriptAssignments.
      script: scriptForAppName(name),
      // StikDebug waits forever (its own socket, no read deadline). Our tunnel refuses a read that
      // has been blocked for 120 s, so a wait is bounded just under that and a dropped connection
      // is replaced instead of ending the session — see `nextStop`.
      windowMs: 110_000,
      onStep: (step, detail) => {
        if (step === "launch") say("apps.jitLaunched", { pid: detail ?? "" })
        if (step === "attach") say("apps.jitAttached")
        if (step === "regions") say("apps.jitRegions", { count: Number(detail ?? "0") })
      },
      onTrace: line => sayRaw(line),
    })
    if (result.regions > 0) {
      say("apps.jitDone", { name, count: result.regions }, "ok")
    } else {
      // Nothing was prepared: the app never asked. On a device without TXM the attach alone is
      // all it needed; on one with it, this app is not JIT-capable (or did not get that far).
      const message = t("apps.jitNoRequest", { name })
      fail(message)
      say("apps.jitNoRequest", { name }, "warn")
    }
  } catch (error) {
    const stage = error instanceof EnableJITError
      ? `${t(JIT_STAGE[error.stage])}: `
      : error instanceof DdiError ? `${t(DDI_STAGE[error.stage])}: ` : ""
    const message = `${stage}${describe(error)}`
    fail(message)
    // The daemon names the mount point when something else already holds it.
    if (message.includes("mkdir custom mount path")) say("apps.ddiMountConflict", { message }, "error")
    else say("apps.jitFailed", { name, message }, "error")
  }
}
