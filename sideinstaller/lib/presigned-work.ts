import type { EngineContext, PresignedImport } from "./engine-contracts"
import { acquireArchive } from "./install-archive"
import {
  appInfoFrom, installOutcomeError, installProgress, requireIpaPlatform,
  type AppLink, type InstallServices, type InstallTracker,
} from "./install-shared"
import { CERTIFICATE_KEY } from "./livecontainer"
import { installPresigned, presignedKindFor } from "./presigned"
import { openBundleUploader } from "./rsd"
import { StepError } from "./step-error"

export async function runPresignedInstall(
  ctx: EngineContext, tracker: InstallTracker, { kind, signature }: PresignedImport, services: InstallServices,
): Promise<void> {
  const { plan, deviceTarget } = await services.planInstallDevice(ctx)
  const shown = installProgress(ctx, tracker)
  shown.prepare()

  const { ipa } = await acquireArchive(ctx)
  if (!FileManager.existsSync(ipa.path)) throw new StepError("install.ipaMissing", { path: ipa.path })
  const app = appInfoFrom(signature.manifest)
  requireIpaPlatform(app, deviceTarget.platform)
  if (presignedKindFor(signature, deviceTarget) !== kind) throw new StepError("install.presigned.otherDevice")
  if (kind === "store" && signature.sinf === null) throw new StepError("install.store.noLicense")
  ctx.say(kind === "store" ? "install.store.using" : "install.presigned.using", { name: app.name, version: app.version })

  const opened = await services.openInstallLink(ctx, plan, deviceTarget)
  try {
    const device: AppLink = opened.kind === "iphone" ? opened.link : { open: serviceName => opened.session.open(serviceName) }
    const claimed = signature.applicationIdentifier
    const replaces = claimed !== null && await services.mustReplace(ctx, device, app, async () => claimed)

    shown.enterTransfer()

    await installPresigned({
      open: serviceName => device.open(serviceName),
      openUploader: () => opened.kind === "iphone"
        ? openBundleUploader(opened.link, "signet-presigned")
        : import("./atv").then(atv => atv.openTvUploader(opened.session)),
    }, ipa.path, kind, signature, {
      onUpload: (bytes, total) => shown.upload(bytes, total),
      beforeInstall: async () => {
        if (replaces) await services.removeInstalled(ctx, device, app)
      },
      onInstall: update => shown.reportInstall(update),
    }).catch((error: unknown) => { throw installOutcomeError(error) })
  } finally {
    if (opened.kind === "iphone") await opened.link.close()
    else await opened.session.close()
  }

  const trust = signature.profile === null ? "none" : services.installTrustOf(signature.profile, true, deviceTarget.platform)
  Storage.set("install.name", app.name)
  Storage.set("install.version", app.version)
  Storage.set("install.trust", trust)
  Storage.remove(CERTIFICATE_KEY)
  ctx.say("install.done", { name: app.name, version: app.version }, "ok")
  if (trust === "developer") ctx.say("install.trustDeveloper", { name: app.name }, "warn")
}
