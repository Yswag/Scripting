import type { Bytes } from "../util"
import { fromBase64, fromUtf8, sha256, toBase64, toHex, utf8 } from "../util"
import { openAdiMachine, type AdiMachine, type AdiPlatform } from "./adi"
import { DEFAULT_MACHINE } from "./machine-profile"

const API_PORT = 8798
const RINFO_KEY = "local_anisette_rinfo.json"
const SERIAL_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

export const LOCAL_ROUTING_INFO = "17106176"

interface Running {
  url: string
  api: HttpServer
}

let running: Running | null = null

function localDeviceId(identifier: Bytes): string {
  const hex = toHex(identifier)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

export function localMachineMdLu(identifier: Bytes): string {
  return toBase64(utf8(localDeviceId(identifier)))
}

export function localMachineSerial(identifier: Bytes): string {
  const prefix = utf8("sideinstaller:adi:serial:v1\u0000")
  const material = new Uint8Array(prefix.length + identifier.length)
  material.set(prefix, 0)
  material.set(identifier, prefix.length)
  const digest = sha256(material)
  let serial = ""
  for (let index = 0; index < 10; index += 1) serial += SERIAL_ALPHABET[digest[index] & 31]
  return serial
}

export function isLocalAnisette(address: string): boolean {
  return address.trim().replace(/\/+$/, "").startsWith("http://127.0.0.1:")
}

export function localAnisetteIsRunning(): boolean {
  return running !== null
}

export function localAnisetteUrl(): string {
  if (running === null) throw new Error("the local anisette server is not running")
  return running.url
}

function json(payload: unknown): HttpResponse {
  return HttpResponse.ok(HttpResponseBody.text(JSON.stringify(payload)))
}

function startFailure(server: HttpServer, port: number): string | null {
  const answer = server.start({ port, forceIPv4: true }) as string | null | undefined
  return answer ? String(answer) : null
}

function rinfoTable(): Record<string, string> {
  const saved = Storage.get<Record<string, string>>(RINFO_KEY)
  return saved !== null && typeof saved === "object" ? { ...saved } : {}
}

function rememberRinfo(identifierHex: string, rinfo: string): void {
  if (rinfo === "") return
  const table = rinfoTable()
  table[identifierHex] = rinfo
  Storage.set(RINFO_KEY, table)
}

function requestJson(request: HttpRequest): Record<string, any> {
  const text = fromUtf8(new Uint8Array((request.body as any).toArrayBuffer()))
  return text === "" ? {} : JSON.parse(text)
}

function requestedPlatform(value: unknown): AdiPlatform {
  return value === "windows" ? "windows" : "mac"
}

export function localMachineHeaders(identifier: Bytes, platform: AdiPlatform): Record<string, string> {
  if (platform === "windows") return {}
  return {
    "X-Apple-I-MD-LU": localMachineMdLu(identifier),
    "X-Apple-I-SRL-NO": localMachineSerial(identifier),
    "X-Apple-Client-App-Name": "akd",
    "X-Apple-I-Client-Time": new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    "X-Apple-I-TimeZone": "UTC",
    "X-Apple-Locale": "en_US",
  }
}

interface PendingProvisioning {
  identifierHex: string
  machine: AdiMachine
}

const pending = new Map<unknown, PendingProvisioning>()

export async function startLocalAnisette(): Promise<string> {
  if (running !== null) return running.url
  const api = new HttpServer()
  try {
    api.listenAddressIPv4 = "127.0.0.1"
    api.registerAsyncHandler("/v3/client_info", async () =>
      json({ client_info: DEFAULT_MACHINE.clientInfo, user_agent: DEFAULT_MACHINE.userAgent }),
    )

    api.registerAsyncHandler("/v3/get_headers", async request => {
      const body = requestJson(request)
      const identifier = String(body.identifier ?? "")
      const adiPb = String(body.adi_pb ?? "")
      if (identifier === "" || adiPb === "") return json({ result: "Fail", message: "identifier and adi_pb are required" })
      let identifierBytes: Uint8Array
      try {
        identifierBytes = fromBase64(identifier)
      } catch {
        return json({ result: "Fail", message: "identifier is not base64" })
      }
      const platform = requestedPlatform(body.platform)
      const machine = openAdiMachine(identifierBytes, adiPb, platform)
      const minted = machine.mint(Math.floor(Date.now() / 1000))
      if (minted === null) return json({ result: "Fail", message: "ADIOTPRequest returned -45061" })
      const rinfo = rinfoTable()[toHex(identifierBytes)] ?? LOCAL_ROUTING_INFO
      return json({
        result: "Headers",
        "X-Apple-I-MD": minted.otp,
        "X-Apple-I-MD-M": minted.mid,
        "X-Apple-I-MD-RINFO": rinfo,
        ...localMachineHeaders(identifierBytes, platform),
      })
    })

    api.registerWebsocket("/v3/provisioning_session", {
      onConnected: session => { session.writeText(JSON.stringify({ result: "GiveIdentifier" })) },
      handleText: (session, text) => {
        try {
          const message = JSON.parse(text)
          if (typeof message.identifier === "string") {
            const identifier = fromBase64(message.identifier)
            const machine: AdiMachine = openAdiMachine(identifier, null, requestedPlatform(message.platform))
            pending.set(session, { identifierHex: toHex(identifier), machine })
            session.writeText(JSON.stringify({ result: "GiveStartProvisioningData" }))
            return
          }
          const state = pending.get(session)
          if (state === undefined) throw new Error("anisette: provisioning has not been identified")
          if (typeof message.spim === "string") {
            const cpim = state.machine.startProvisioning(message.spim, Math.floor(Date.now() / 1000))
            session.writeText(JSON.stringify({ result: "GiveEndProvisioningData", cpim }))
            return
          }
          if (typeof message.ptm === "string") {
            const adiPb = state.machine.finishProvisioning(message.ptm, String(message.tk ?? ""))
            if (typeof message.rinfo === "string") rememberRinfo(state.identifierHex, message.rinfo)
            pending.delete(session)
            session.writeText(JSON.stringify({ result: "ProvisioningSuccess", adi_pb: adiPb }))
          }
        } catch (error) {
          pending.delete(session)
          const message = error instanceof Error ? error.message : String(error)
          session.writeText(JSON.stringify({ result: "Fail", message }))
        }
      },
      onDisconnected: session => { pending.delete(session) },
    })

    let apiError = startFailure(api, API_PORT)
    if (apiError !== null) apiError = startFailure(api, 0)
    if (apiError !== null) throw new Error(apiError)
    const apiPort = api.port
    if (apiPort === null) throw new Error("the anisette server did not report a port")
    running = { url: `http://127.0.0.1:${apiPort}`, api }
    return running.url
  } catch (error) {
    try { api.stop() } catch { /* not started */ }
    throw error instanceof Error ? error : new Error(String(error))
  }
}

export function stopLocalAnisette(): void {
  const current = running
  if (current === null) return
  running = null
  pending.clear()
  try { current.api.stop() } catch { /* already down */ }
}
