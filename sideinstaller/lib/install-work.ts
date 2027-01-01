import {
  MACHINE_NAME, SIDECONF_FILE_NAME, activeAccount, importsAccountConfigSilently, loadTeam, sideconfBytes,
  type AnisetteIdentity, type AppGroup, type PortalClient, type RsaJwk,
} from "./apple"
import { rememberInstalled, recordOfInstall, type InstallFacts } from "./apps"
import { TvInstalledStore, tvRecordOfInstall } from "./tv-state"
import type { EngineContext } from "./engine-contracts"
import { lockdownRecordXml } from "./direct"
import { extractIpaIcon, placeholderIcon } from "./icons"
import { acquireArchive } from "./install-archive"
import { portalIdentifier, provisionApp, requireProfilePlatform, type ProvisionRequest } from "./install-provision"
import {
  SIDE_STORE_IDENTIFIER, appInfoFrom, installOutcomeError, installProgress, requireIpaPlatform, sameApp, withoutResult,
  type AppInfo, type InstallServices, type InstallTracker,
} from "./install-shared"
import { deliverApp, prepareBundle, type DeliveryKind, type DeliveryRetry, type PreparedBundle } from "./install"
import { CERTIFICATE_KEY, certificatePushURL, isLiveContainer } from "./livecontainer"
import type { TranslationKey } from "./i18n"
import { isEncryptedIpa } from "./presigned"
import { megabytes } from "./progress"
import { PairStore, pairingFileToXml } from "./rpp"
import {
  documentsPrefix, handoffRecord, pairingTargetFor, preferencesPath, seedPairingFile,
  type DeliveryStage, type DeviceLink, type PairingTarget, type SeedOutcome,
} from "./rsd"
import {
  MachOTooLargeError, buildPkcs12, entitlementsFor, keyFromJwk, signBundle,
  type BundleSource, type ProvisioningProfile,
} from "./sign"
import { StepError } from "./step-error"
import {
  asDict, archivePath, isValidBundleIdentifier, parsePlist, readIpaManifest, readUnpackedManifest,
  removeUnpackedDirectory, str, unpackDirectory, yieldToRuntime,
  type Bytes,
} from "./util"

const DELIVERY_KIND: Record<DeliveryKind, TranslationKey> = {
  archive: "install.delivery.asArchive",
  folder: "install.delivery.asFolder",
  stream: "install.delivery.asStream",
}

const DELIVERY_RETRY: Record<DeliveryRetry, TranslationKey> = {
  archive: "install.delivery.retryArchive",
  folder: "install.delivery.retryFolder",
  unpacked: "install.delivery.retryUnpacked",
}

const DELIVERY_STAGE: Record<DeliveryStage, TranslationKey> = {
  uploaded: "install.delivery.uploaded",
  released: "install.delivery.released",
  installRequested: "install.delivery.installRequested",
  installStarted: "install.delivery.installStarted",
}

function textOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function machOTooLarge(error: unknown, appPath: string): unknown {
  if (!(error instanceof MachOTooLargeError)) return error
  return new StepError("install.machOTooLarge", {
    file: error.path.startsWith(`${appPath}/`) ? error.path.slice(appPath.length + 1) : error.path,
    size: megabytes(error.bytes),
  })
}

function countBundles(bundlePath: string, source: BundleSource): number {
  return 1 + source.inspect(bundlePath).nested
    .reduce((sum, relative) => sum + countBundles(`${bundlePath}/${relative}`, source), 0)
}

function sameBytes(left: Bytes, right: Bytes): boolean {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false
  }
  return true
}

function sideStoreImportsAccountConfigSilently(appPath: string): boolean {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) return false
  const toBytes = (raw: any): Bytes =>
    raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer)

  for (const bundle of [`${appPath}/Frameworks/SideStoreApp.framework`, appPath]) {
    if (!manager.existsSync(`${bundle}/Info.plist`)) continue
    const info = asDict(parsePlist(toBytes(manager.readAsBytesSync(`${bundle}/Info.plist`))))
    const identifier = str(info, "CFBundleIdentifier")
    if (identifier === undefined || !identifier.startsWith(SIDE_STORE_IDENTIFIER)) continue
    const executable = str(info, "CFBundleExecutable")
    if (executable === undefined || !manager.existsSync(`${bundle}/${executable}`)) continue
    return importsAccountConfigSilently(toBytes(manager.readAsBytesSync(`${bundle}/${executable}`)))
  }
  return false
}

export interface SeedAccount {
  email: string
  jwk: RsaJwk
  certificateDer: Bytes
  password: string
  anisette: AnisetteIdentity | null
  importsSideconfSilently: boolean
}

type AccountFile =
  | { kind: "ready", relativePath: string, data: Bytes }
  | { kind: "noIdentity" }
  | { kind: "failed", reason: string }

function accountFileFor(target: PairingTarget, account: SeedAccount): AccountFile | null {
  if (target.sideStoreHome === null || account.anisette === null || !account.importsSideconfSilently) return null
  if (account.anisette.adiPb.length === 0) return { kind: "noIdentity" }
  try {
    return {
      kind: "ready",
      relativePath: `${documentsPrefix(target.sideStoreHome)}${SIDECONF_FILE_NAME}`,
      data: sideconfBytes({
        email: account.email,
        certificateDer: account.certificateDer,
        jwk: account.jwk,
        password: account.password,
        anisetteIdentifier: account.anisette.identifier,
        anisetteAdiBlob: account.anisette.adiPb,
      }),
    }
  } catch (error) {
    return { kind: "failed", reason: error instanceof Error ? error.message : String(error) }
  }
}

async function seedPairing(
  device: DeviceLink,
  bundleId: string,
  displayName: string,
  ctx: EngineContext,
  udid: string,
  account: SeedAccount,
  carriesGuest: boolean,
  lockdownXml: string | null,
): Promise<void> {
  const target = pairingTargetFor(displayName, bundleId)
  if (target === null) {
    ctx.say("install.pairingNoTarget", { app: displayName })
    return
  }
  if (target.sideStoreHome === "liveContainer" && !carriesGuest) {
    ctx.say("install.pairingStandalone", { app: displayName })
    return
  }
  if (target.sideStoreHome !== null && !account.importsSideconfSilently) {
    ctx.say("install.accountPromptingImporter", { app: displayName }, "warn")
  }

  const file = new PairStore().load()
  const xml = handoffRecord(target, lockdownXml, file === null ? null : pairingFileToXml(file))
  if (xml === null) {
    if (lockdownXml === null) throw new StepError("install.pairingMissing")
    ctx.say("install.pairingNeedsRemote", { app: target.name }, "warn")
    return
  }

  const accountFile = accountFileFor(target, account)
  ctx.say("install.pairingWriting", { app: target.name, path: target.relativePath })
  let seeded: SeedOutcome
  try {
    seeded = await seedPairingFile({
      link: device,
      bundleId,
      target,
      xml,
      udid,
      ...(accountFile?.kind === "ready" ? { accountFile } : {}),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new StepError("install.pairingFailed", { app: target.name, reason })
  }
  ctx.say("install.pairingWritten", { app: target.name, bytes: seeded.bytes })

  if (target.sideStoreHome !== null && seeded.activeProtocol !== null) {
    ctx.say("install.pairingSettings", {
      app: target.name,
      protocol: seeded.activeProtocol,
      files: seeded.files.length,
      preferences: preferencesPath(target.sideStoreHome, bundleId),
    })
    ctx.say("install.pairingSettingsNote", { app: target.name })
  }
  if (seeded.missingLockdownKeys.length > 0) {
    ctx.say("install.pairingLockdownIncomplete", { keys: seeded.missingLockdownKeys.join(", ") }, "warn")
  }
  if (seeded.error !== null) {
    ctx.say("install.pairingNewerFormatFailed", { app: target.name, reason: seeded.error }, "warn")
  }

  if (accountFile === null) return
  if (accountFile.kind === "noIdentity") {
    ctx.say("install.accountNoIdentity", { app: target.name }, "warn")
    return
  }
  const reason = accountFile.kind === "failed" ? accountFile.reason : seeded.accountError
  if (accountFile.kind === "failed" || reason !== null) {
    ctx.say("install.accountFailed", { app: target.name, reason: reason ?? "" }, "warn")
    return
  }
  ctx.say("install.accountWritten", { app: target.name, path: accountFile.relativePath, bytes: accountFile.data.length })
}

export async function runInstall(ctx: EngineContext, tracker: InstallTracker, services: InstallServices): Promise<void> {
  const customInput = ctx.customBundleId
  const customIdentifier = customInput === undefined ? undefined : customInput.trim()
  if (customIdentifier !== undefined && !isValidBundleIdentifier(customIdentifier)) {
    throw new StepError("install.customIdInvalid", { id: customIdentifier })
  }
  const { plan, directRecord, deviceTarget } = await services.planInstallDevice(ctx)
  const udid = deviceTarget.udid
  const deviceName = deviceTarget.name
  const platform = deviceTarget.platform
  const tvRecord = deviceTarget.tv
  const customCertRecord = services.activeCustomCert()
  const customBundle: import("./custom-certs").LoadedCustomCertificate | null = customCertRecord === null
    ? null
    : (await import("./custom-certs")).loadCustomCertificateBundle(customCertRecord.serial)
  const email = customBundle !== null ? customBundle.record.name : (activeAccount() ?? "")
  if (customBundle === null && email === "") throw new StepError("identity.noAccount")
  const teamId = customBundle !== null ? customBundle.record.teamId : loadTeam(email)
  if (customBundle === null && teamId === "") throw new StepError("install.noTeam")

  const shown = installProgress(ctx, tracker)
  shown.prepare()

  // 1. the archive: an imported IPA, a source's app, the URL override, or the chosen build.
  const { ipa: downloaded, imported } = await acquireArchive(ctx)
  const ipaPath = downloaded.path
  ctx.say(imported ? "install.imported" : "install.downloaded", {
    megabytes: (downloaded.bytes / (1024 * 1024)).toFixed(1),
    path: ipaPath,
  })

  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new StepError("install.noFileManager")
  if (!manager.existsSync(ipaPath)) throw new StepError("install.ipaMissing", { path: ipaPath })
  const iconPath = (await extractIpaIcon(ipaPath))?.path ?? null
  const manifest = await readIpaManifest(ipaPath)
  const early = manifest === null ? null : appInfoFrom(manifest)
  if (early !== null) requireIpaPlatform(early, platform)
  if (await isEncryptedIpa(ipaPath)) throw new StepError("install.encrypted")

  // 2. read what needs signing out of the archive, open the device link, and start on the portal,
  // all at once: the portal needs only what the archive calls itself, the device link needs nothing
  // from either, and what signing leaves alone goes up as soon as the device link is there.
  ctx.say("install.unpacking", { path: ipaPath })
  const preparing = prepareBundle(ipaPath, unpackDirectory(), tvRecord !== null ? "tree" : "archive")
  const linking = services.openInstallLink(ctx, plan, deviceTarget)
  const request = (app: AppInfo): ProvisionRequest => ({ email, teamId, udid, deviceName, app, platform, customIdentifier })
  const provisionCustom = async (app: AppInfo) => {
    requireProfilePlatform(customBundle!.profile, platform)
    return {
      client: null as PortalClient | null,
      identifier: customIdentifier ?? app.identifier,
      group: null as AppGroup | null,
      granted: [] as string[],
      capabilities: [] as string[],
      profile: customBundle!.profile,
      altAppGroups: undefined as string[] | undefined,
      key: keyFromJwk(customBundle!.jwk),
      jwk: customBundle!.jwk,
      identity: {
        certificateDer: customBundle!.certificateDer,
        certificate: {
          serialNumber: customBundle!.record.serial,
          expirationDate: customBundle!.record.expiresAt ? new Date(customBundle!.record.expiresAt) : null,
          machineId: MACHINE_NAME,
        },
      },
      extraChain: customBundle!.chain,
    }
  }
  let provisioning: Promise<{
    client: PortalClient | null
    identifier: string
    group: AppGroup | null
    granted: string[]
    capabilities: string[]
    profile: ProvisioningProfile
    altAppGroups: string[] | undefined
    key: ReturnType<typeof keyFromJwk>
    jwk: RsaJwk
    identity: { certificateDer: Bytes, certificate: { serialNumber: string | null, expirationDate: Date | null, machineId?: string | null } }
    extraChain?: Bytes[]
  }> | null = early === null ? null : (customBundle !== null ? provisionCustom(early) : provisionApp(ctx, request(early), services))
  for (const pending of [preparing, linking, provisioning]) pending?.catch(() => {})

  try {
    const prepared = await preparing
    const app = appInfoFrom(readUnpackedManifest(prepared.appPath))
    ctx.say("install.unpacked", { identifier: app.identifier, version: app.version })
    if (early !== null && !sameApp(early, app)) {
      throw new Error(`the archive's Info.plist read as ${early.identifier} ${early.version}, the unpacked one as ${app.identifier} ${app.version}`)
    }
    if (provisioning === null) {
      requireIpaPlatform(app, platform)
      provisioning = customBundle !== null ? provisionCustom(app) : provisionApp(ctx, request(app), services)
      provisioning.catch(() => {})
    }
    const provisioned = provisioning
    const opened = await linking
    if (opened.kind === "appleTv") {
      try {
        await (await import("./atv")).preflightTvInstall(opened.session)
      } catch (error) {
        throw new StepError("install.tvAfcUnavailable", { message: textOf(error) })
      }
    }
    const appLink: Pick<DeviceLink, "open"> = opened.kind === "iphone" ? opened.link : { open: serviceName => opened.session.open(serviceName) }
    const target = { identifier: customIdentifier ?? (customBundle !== null ? app.identifier : portalIdentifier(app, teamId)), name: app.name }
    let replaces = await services.mustReplace(ctx, appLink, target, async () => {
      const { profile, identifier } = await provisioned
      return String(entitlementsFor(profile, identifier)["application-identifier"])
    })
    let lastDecile = -1
    const trailing = (bytes: number, total: number) => {
      shown.upload(bytes, total)
      if (total <= 0) return
      const decile = Math.floor((bytes / total) * 10)
      if (decile === lastDecile) return
      lastDecile = decile
      ctx.say("install.progress", { percent: decile * 10, phase: prepared.bundleName })
    }
    shown.enterTransfer({ key: "install.phase.portal" })

    // 3. sign it, with the profile the portal cut and the certificate that belongs to the key this
    // account already has. A failure here is the install's own, not the delivery's to retry.
    const sign = async (target: PreparedBundle): Promise<void> => {
      const { identifier, profile, altAppGroups, key, identity, extraChain } = await provisioned
      const chain = [
        ...(extraChain ?? []),
        ...profile.developerCertificates.filter(certificate => !sameBytes(certificate, identity.certificateDer)),
      ]
      ctx.say("install.certificateChain", { count: chain.length, team: profile.teamIdentifier ?? "none" })
      const bundleTotal = countBundles(target.appPath, target.source)
      let bundlesSigned = 0
      const reportSigning = () => {
        shown.setForeground({ key: "install.phase.sign", params: { done: bundlesSigned, total: bundleTotal } })
        shown.reportTransfer()
      }
      reportSigning()
      await yieldToRuntime()
      const signed = await signBundle(target.appPath, {
        profile,
        certificate: identity.certificateDer,
        // The profile carries the chain the device checks the signature against — this one has the
        // developer certificate and the WWDR intermediate — and the reference signer puts the whole
        // thing in the CMS; here they are the candidates it builds that chain from, Apple's own CAs
        // included. Ours used to carry the leaf alone.
        chain,
        privateKey: key,
        identifier,
        altAppGroups,
        source: target.source,
        onBundle: async (path, bundleIdentifier) => {
          ctx.say("install.signedBundle", {
            path: path.slice(target.appPath.length + 1) || target.bundleName,
            identifier: bundleIdentifier,
          })
          bundlesSigned = Math.min(bundleTotal, bundlesSigned + 1)
          reportSigning()
          await yieldToRuntime()
        },
      }).catch((error: unknown) => { throw machOTooLarge(error, target.appPath) })
      ctx.say("install.signed", { bundles: bundleTotal, libraries: signed.libraries.length })
      if (replaces) {
        await services.removeInstalled(ctx, appLink, { identifier, name: app.name })
        replaces = false
      }
      shown.setForeground(null)
      shown.restartRate()
      shown.reportTransfer()
    }

    // 4. Hand it over, as one IPA or as a folder, whichever the device unpacks sooner.
    const deliveredAt = Date.now()
    let delivered: { appPath: string, bundleName: string, files: number }
    if (opened.kind === "appleTv") {
      await sign(prepared)
      const uploaded = await (await import("./atv")).installAppOnTv(opened.session, prepared.appPath, prepared.bundleName, target.identifier, {
        onUpload: chunk => trailing(chunk.bytes, chunk.total),
        onInstall: shown.reportInstall,
      }).catch((error: unknown) => { throw installOutcomeError(error) })
      delivered = { appPath: prepared.appPath, bundleName: prepared.bundleName, files: uploaded.files }
    } else {
      delivered = await deliverApp(ipaPath, prepared, opened.link, {
        unpackDirectory: unpackDirectory(),
        glue: archivePath(`glue-${Date.now()}.bin`),
        icon: iconPath === null ? undefined : placeholderIcon(iconPath) ?? undefined,
        handlers: {
          sign,
          onAttempt: (kind, shape) => {
            shown.resetUpload()
            lastDecile = -1
            ctx.say(DELIVERY_KIND[kind], { files: shape.files, megabytes: (shape.bytes / (1024 * 1024)).toFixed(1) })
          },
          onRetry: (next, error) => {
            shown.setForeground(null)
            ctx.say(DELIVERY_RETRY[next], { message: textOf(error) }, "warn")
          },
          onUpload: trailing,
          onInstall: shown.reportInstall,
          onStage: (stage: DeliveryStage) => {
            ctx.say(DELIVERY_STAGE[stage], { seconds: ((Date.now() - deliveredAt) / 1000).toFixed(1) })
            if (stage === "installStarted") {
              shown.setForeground(null)
              shown.enterDevice()
              shown.reportDevice()
              return
            }
            shown.setForeground({ key: "install.phase.staging" })
            shown.reportTransfer()
          },
          onPause: paused => {
            ctx.say(paused ? "install.paused" : "install.resumed")
            if (tracker.timeline.phase !== "transfer") return
            shown.setForeground(paused ? { key: "install.phase.paused" } : null)
            shown.restartRate()
            shown.reportTransfer()
          },
        },
      }).catch((error: unknown) => {
        const ready = withoutResult(error)
        throw installOutcomeError(ready)
      })
    }
    const { client, identifier, group, granted, capabilities, profile, jwk, identity } = await provisioned
    const guest = app.guest
    // What the archives this step hands over are protected with: AltStore-family apps expect the
    // certificate's machine id, and the file carries whatever this is either way.
    const certificatePassword = identity.certificate.machineId ?? MACHINE_NAME
    ctx.say("install.installed", { bundle: delivered.bundleName, files: delivered.files })

    // What the Apps page will list: the App ID it was signed as, the profile's seven days, and the
    // group that App ID holds. Nothing reads the device for that — this is the record.
    const installFacts: InstallFacts = {
      identifier,
      name: app.name,
      version: app.version,
      appGroup: group !== null && granted.includes(group.identifier) ? group.identifier : null,
      teamId,
      account: email,
      profile,
      // What a refresh asks Apple about: the signature carries this certificate, and its expiry
      // tells "revoked" apart from "expired" once the serial is no longer in the listing.
      certificateSerial: identity.certificate.serialNumber,
      certificateExpiresAt: identity.certificate.expirationDate,
      signerKind: customBundle !== null ? "customCert" : "appleId",
      capabilities,
    }
    if (opened.kind === "iphone") rememberInstalled(recordOfInstall(installFacts))
    else new TvInstalledStore().remember(tvRecordOfInstall(udid, installFacts))

    // The certificate hand-off only helps a SideStore that imports it by itself; the prompting
    // kind would ask for a file password on every launch instead, so it gets nothing.
    if (opened.kind === "iphone") {
      const importsSideconfSilently = sideStoreImportsAccountConfigSilently(delivered.appPath)
      await seedPairing(opened.link, identifier, app.name, ctx, udid, {
        email,
        jwk,
        certificateDer: identity.certificateDer,
        password: certificatePassword,
        anisette: client?.anisette.identity ?? null,
        importsSideconfSilently,
      }, guest, directRecord !== null ? lockdownRecordXml() : null)
    }

    // What the finished run's popup names, which outlives this line.
    Storage.set("install.name", app.name)
    Storage.set("install.version", app.version)
    const trust = services.installTrustOf(profile, customBundle !== null, platform)
    Storage.set("install.trust", trust)
    // LiveContainer keeps its certificate where nothing but itself can write, so it is handed over
    // afterwards instead: the popup that ends the run carries the URL its scheme takes.
    if (isLiveContainer(app.identifier)) {
      const p12 = buildPkcs12({
        certificateDer: identity.certificateDer,
        jwk,
        password: certificatePassword,
      })
      Storage.set(CERTIFICATE_KEY, certificatePushURL(p12, certificatePassword))
      ctx.say("install.certificateReady", { app: app.name })
    } else {
      Storage.remove(CERTIFICATE_KEY)
    }
    ctx.say("install.done", { name: app.name, version: app.version }, "ok")
    // The original app's own guide ends here, and it is not decoration: iOS opens no
    // development-signed app until its certificate is trusted.
    if (trust !== "none") {
      ctx.say(trust === "developer" ? "install.trustDeveloper" : "install.trust", { name: app.name }, "warn")
    }
  } finally {
    const settled = await Promise.allSettled([preparing, linking, provisioning])
    const opened = settled[1]
    if (opened.status === "fulfilled") {
      if (opened.value.kind === "iphone") await opened.value.link.close()
      else await opened.value.session.close()
    }
    removeUnpackedDirectory()
  }
}
