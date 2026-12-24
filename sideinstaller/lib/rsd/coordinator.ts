import type { PackageRecord } from "../pyhost"
import {
  encodeXpcBody, XPC_FLAG, xpcData, xpcDictionary, xpcFileTransfer, xpcInt64, xpcString, xpcUInt64, type XpcValue,
} from "../rpp"
import { StreamLoanError, type ConnectionLender, type StreamRemainder } from "../tunnel"
import { fromUtf8, type Bytes } from "../util"
import { describeArchivedError } from "./archived-error"
import type { DeliveryStage } from "./delivery"
import type { DeviceLink } from "./device"
import { watchHomeScreen } from "./home-screen"
import { InstallationProxy, type InstallProgress } from "./installation"
import { RemoteXpcSession } from "./remote-xpc"
import { SERVICES } from "./stream"

const INSTALL_COORDINATION = "com.apple.remote.installcoordination_proxy"
const TRANSFER_ID = 1n
const ICON_PNG = 1n
const MESSAGE = { progress: 2, installed: 3, failed: 4 } as const
const PHASE_INSTALL = 2
const PROGRESS_MS = 250
const TICK_MS = 1000
const SILENCE_MS = 120_000
const LOOKUP_FOR_MS = 30_000
const LOOKUP_INTERVAL_MS = 2000
const DICTIONARY_PREFIX = 20
const CANCELLED = ["com.apple.frontboard.app-library", "SpringBoard requested cancellation via FBSApplicationPlaceholder"]

export interface StreamPackage {
  wrapper: string
  records: PackageRecord[]
  expandedBytes: number
  wireBytes: number
}

export interface StreamedApp {
  identifier: string
  version: string
  name: string
  icon?: Bytes
  package: StreamPackage
}

export interface StreamInstallHandlers {
  onUpload?: (sent: number, total: number) => void
  onInstall?: (progress: InstallProgress) => void
  onStage?: (stage: DeliveryStage) => void
  onPause?: (paused: boolean) => void
}

export type StreamFailure = "interrupted" | "rejected" | "cancelled" | "unanswered"

export class StreamInstallError extends Error {
  constructor(readonly kind: StreamFailure, message: string) {
    super(`stream install: ${message}`)
    this.name = "StreamInstallError"
  }
}

type Outcome = { installed: true } | { installed: false, kind: "rejected" | "cancelled", reason: string }

function sleep(ms: number): Promise<void> {
  return new Promise<void>(resolve => { setTimeout(() => resolve(), ms) })
}

function textOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function entryBytes(key: string, value: XpcValue): Bytes {
  return encodeXpcBody(xpcDictionary([[key, value]])).subarray(DICTIONARY_PREFIX)
}

const FAILURE_ENTRIES: Bytes[] = [xpcInt64, xpcUInt64].map(number => entryBytes("InstallMessageType", number(BigInt(MESSAGE.failed))))

export function installRequest(app: StreamedApp): XpcValue {
  const one = xpcUInt64(1n)
  return xpcDictionary([
    ["RequestVersion", one],
    ["ProtocolVersion", one],
    ["RequestType", one],
    ["AssetSize", xpcUInt64(BigInt(app.package.expandedBytes))],
    ["AssetStreamFD", xpcFileTransfer(TRANSFER_ID, xpcDictionary([["s", xpcUInt64(BigInt(app.package.wireBytes))]]))],
    ["RemoteInstallOptions", xpcDictionary([
      ["Importance", one],
      ["BundleID", xpcString(app.identifier)],
      ["BundleVersion", xpcString(app.version)],
      ["LocalizedName", xpcString(app.name)],
      ["TargetLastPathComponent", xpcString(app.package.wrapper)],
      ...(app.icon === undefined ? [] : [
        ["IconData", xpcData(app.icon)], ["IconDataType", xpcUInt64(ICON_PNG)],
      ] as Array<[string, XpcValue]>),
    ])],
  ])
}

export function readFailure(message: Record<string, unknown>): Outcome {
  const data = message.ErrorData
  if (data instanceof Uint8Array) {
    const text = fromUtf8(data)
    if (CANCELLED.every(part => text.includes(part))) return { installed: false, kind: "cancelled", reason: "cancelled on the Home Screen" }
    const described = describeArchivedError(data)
    if (described !== null) return { installed: false, kind: "rejected", reason: described }
  }
  return { installed: false, kind: "rejected", reason: typeof message.Error === "string" ? message.Error : "the device refused the app" }
}

export function canStreamInstall(device: DeviceLink): boolean {
  return device.lender !== undefined && device.handshake.services.has(INSTALL_COORDINATION)
}

async function installedAt(device: DeviceLink, identifier: string): Promise<string | null> {
  const proxy = await InstallationProxy.connect(await device.open(SERVICES.installationProxy), "sideinstaller-lookup")
  try {
    const app = (await proxy.lookup([identifier]))[identifier]
    return app === undefined || app.IsPlaceholder === true || typeof app.Path !== "string" ? null : app.Path
  } finally {
    await proxy.disconnect()
  }
}

class StreamInstall {
  private outcome: Outcome | null = null
  private paused = false
  private started = false
  private relayPause: (() => void) | null = null

  constructor(
    private readonly session: RemoteXpcSession, private readonly app: StreamedApp, private readonly handlers: StreamInstallHandlers,
  ) { }

  setPaused(paused: boolean): void {
    this.paused = paused
    this.handlers.onPause?.(paused)
    this.relayPause?.()
  }

  async send(lender: ConnectionLender): Promise<Outcome | null> {
    const { records, wireBytes } = this.app.package
    await this.session.send(installRequest(this.app), XPC_FLAG.DataFlag | XPC_FLAG.AlwaysSet)
    const loan = await this.session.lendFileTransfer(0, TRANSFER_ID, lender, FAILURE_ENTRIES)
    const relayPause = () => { loan.operation({ kind: "pause", paused: this.paused }).catch(() => { }) }
    this.relayPause = relayPause
    if (this.paused) relayPause()

    let finished = false
    const running = loan.operation({ kind: "package", records, size: wireBytes }).finally(() => { finished = true })
    const settled = running.then(() => { }, () => { })
    const reporting = (async () => {
      let reported = 0
      while (!finished) {
        await Promise.race([sleep(PROGRESS_MS), settled])
        const sent = finished ? 0 : await loan.progress().catch(() => 0)
        if (sent > reported) this.handlers.onUpload?.(reported = sent, wireBytes)
      }
    })()

    let remainder: StreamRemainder
    try {
      await running
      this.relayPause = null
      remainder = await loan.end()
    } catch (error) {
      this.relayPause = null
      return this.afterBreak(error)
    } finally {
      await reporting
    }
    this.take(remainder)
    if (this.outcome !== null) return this.outcome
    if (!remainder.ended) throw new StreamInstallError("interrupted", "the device ended the transfer early")
    this.handlers.onUpload?.(wireBytes, wireBytes)
    this.handlers.onStage?.("uploaded")
    return null
  }

  private afterBreak(error: unknown): Outcome | null {
    const remainder = error instanceof StreamLoanError ? error.remainder : null
    if (remainder !== null) this.take(remainder)
    if (this.outcome !== null) return this.outcome
    const kind: StreamFailure = remainder !== null && !remainder.ended ? "interrupted" : "unanswered"
    throw new StreamInstallError(kind, textOf(error))
  }

  private take(remainder: StreamRemainder): void {
    this.session.resume(remainder)
    for (const message of this.session.takeReceived()) this.read(message)
  }

  async answer(): Promise<Outcome> {
    let next: Promise<unknown> | null = null
    let quiet = 0
    while (this.outcome === null) {
      next ??= this.session.receiveEither()
      next.catch(() => { })
      const arrived: { message: unknown } | null = await Promise.race([
        next.then(message => ({ message })), sleep(TICK_MS).then(() => null),
      ])
      if (arrived !== null) {
        next = null
        quiet = 0
        this.read(arrived.message)
      } else if (!this.paused && (quiet += TICK_MS) >= SILENCE_MS) {
        throw new Error(`nothing from the device for ${SILENCE_MS / 1000} s`)
      }
    }
    return this.outcome
  }

  private read(message: unknown): void {
    if (this.outcome !== null || message === null || typeof message !== "object") return
    const fields = message as Record<string, unknown>
    const kind = Number(fields.InstallMessageType)
    if (kind === MESSAGE.installed) this.outcome = { installed: true }
    if (kind === MESSAGE.failed) this.outcome = readFailure(fields)
    if (kind !== MESSAGE.progress || Number(fields.ProgressPhase) !== PHASE_INSTALL) return
    if (!this.started) {
      this.started = true
      this.handlers.onStage?.("installStarted")
    }
    const percent = Number(fields.PhaseProgress)
    this.handlers.onInstall?.({ percent: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null, status: "InstallingApplication" })
  }
}

async function appearedInstead(device: DeviceLink, identifier: string, before: string | null): Promise<boolean> {
  const deadline = Date.now() + LOOKUP_FOR_MS
  for (;;) {
    const now = await installedAt(device, identifier).catch(() => null)
    if (now !== null && now !== before) return true
    if (Date.now() + LOOKUP_INTERVAL_MS > deadline) return false
    await sleep(LOOKUP_INTERVAL_MS)
  }
}

export async function installStreamed(device: DeviceLink, app: StreamedApp, handlers: StreamInstallHandlers = {}): Promise<void> {
  const { lender } = device
  if (lender === undefined) throw new StreamInstallError("interrupted", "this connection cannot be lent")
  let session: RemoteXpcSession | null = null
  let stopWatching: (() => Promise<void>) | null = null
  let before: string | null
  let install: StreamInstall
  try {
    before = await installedAt(device, app.identifier)
    session = await RemoteXpcSession.open(await device.open(INSTALL_COORDINATION))
    install = new StreamInstall(session, app, handlers)
    stopWatching = await watchHomeScreen(device, app.identifier, paused => install.setPaused(paused)).catch(() => null)
  } catch (error) {
    await session?.close().catch(() => { })
    throw new StreamInstallError("interrupted", textOf(error))
  }

  try {
    let outcome: Outcome
    try {
      outcome = await install.send(lender) ?? await install.answer().catch((error: unknown) => {
        throw new StreamInstallError("unanswered", textOf(error))
      })
    } catch (error) {
      const failure = error instanceof StreamInstallError ? error : new StreamInstallError("interrupted", textOf(error))
      if (failure.kind !== "unanswered" || !await appearedInstead(device, app.identifier, before)) throw failure
      outcome = { installed: true }
    }
    if (!outcome.installed) throw new StreamInstallError(outcome.kind, outcome.reason)
  } finally {
    await stopWatching?.().catch(() => { })
    await session.close().catch(() => { })
  }
}
