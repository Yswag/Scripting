import { runPython } from "../util"
import { discoverTvAt, type TvServiceInfo } from "./discovery"
import { probeTvPort, type TvPortProbe } from "./scan"

export type ManualDiscoveryStage = "mdns" | "scanning" | "probing"

export interface ManualDiscoveryProgress {
  stage: ManualDiscoveryStage
  percent: number
}

export interface ManualDiscoveryOptions {
  onProgress?: (progress: ManualDiscoveryProgress) => void
  isCancelled?: () => boolean
  probeTimeoutMs?: number
  mdnsTimeoutMs?: number
  dialTimeoutMs?: number
  concurrency?: number
  chunkSize?: number
  skipMdns?: boolean
}

export type ManualPortDiscovery =
  | { kind: "found", port: number, probe: TvPortProbe }
  | { kind: "unreachable" }
  | { kind: "notFound" }
  | { kind: "cancelled" }

const PORT_FIRST = 49152
const PORT_LAST = 65535
const CHUNK_PORTS = 256
const DIAL_CONCURRENCY = 128
const DIAL_TIMEOUT_MS = 1500

const CHUNK_MARK = "TVCHUNK:"

export function isTvIpv4(address: string): boolean {
  const parts = address.trim().split(".")
  if (parts.length !== 4) return false
  for (const part of parts) {
    if (!/^[0-9]{1,3}$/.test(part)) return false
    if (part.length > 1 && part.startsWith("0")) return false
    if (Number(part) > 255) return false
  }
  const [a, b] = parts.map(Number)
  if (a === 0 || a === 127) return false
  if (a === 169 && b === 254) return false
  return true
}

function isOverlayAddress(address: string): boolean {
  return address.startsWith("100.")
}

function chunkScript(address: string, first: number, last: number, concurrency: number, timeoutMs: number, abortWhenSilent: boolean): string {
  return `
import errno, json, selectors, socket, time

HOST = ${JSON.stringify(address)}
FIRST = ${first}
LAST = ${last}
WINDOW = ${concurrency}
TIMEOUT = ${timeoutMs / 1000}
ABORT_WHEN_SILENT = ${abortWhenSilent ? "True" : "False"}
SILENT_ERRORS = (errno.ETIMEDOUT,)

selector = selectors.DefaultSelector()
inflight = {}
open_ports = []
dialed = 0
answered = 0
timed_out = 0
unreachable = False
started = time.time()
ports = list(range(FIRST, LAST + 1))
index = 0

def close(sock):
    try:
        selector.unregister(sock)
    except Exception:
        pass
    try:
        sock.close()
    except Exception:
        pass
    inflight.pop(sock, None)

while index < len(ports) or inflight:
    while index < len(ports) and len(inflight) < WINDOW:
        port = ports[index]
        index += 1
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setblocking(False)
        code = sock.connect_ex((HOST, port))
        if code == 0:
            open_ports.append(port)
            dialed += 1
            answered += 1
            sock.close()
        elif code in (errno.EINPROGRESS, errno.EWOULDBLOCK, errno.EALREADY):
            selector.register(sock, selectors.EVENT_WRITE, port)
            inflight[sock] = time.time()
        elif code in SILENT_ERRORS:
            dialed += 1
            timed_out += 1
            sock.close()
        else:
            dialed += 1
            answered += 1
            sock.close()
    if ABORT_WHEN_SILENT and dialed >= WINDOW and answered == 0:
        unreachable = True
        break
    if not inflight:
        continue
    for key, _ in selector.select(0.02):
        sock = key.fileobj
        port = key.data
        err = sock.getsockopt(socket.SOL_SOCKET, socket.SO_ERROR)
        close(sock)
        dialed += 1
        if err == 0:
            open_ports.append(port)
            answered += 1
        elif err in SILENT_ERRORS:
            timed_out += 1
        else:
            answered += 1
    now = time.time()
    for sock, at in list(inflight.items()):
        if now - at > TIMEOUT:
            close(sock)
            dialed += 1
            timed_out += 1
    if ABORT_WHEN_SILENT and dialed >= WINDOW and answered == 0:
        unreachable = True
        break

for sock in list(inflight.keys()):
    close(sock)
selector.close()
print(${JSON.stringify(CHUNK_MARK)} + json.dumps({
    "ports": sorted(set(open_ports)),
    "dialed": dialed,
    "timedOut": timed_out,
    "answered": answered,
    "unreachable": unreachable,
    "ms": int((time.time() - started) * 1000),
}))
`
}

interface ChunkResult {
  ports: number[]
  dialed: number
  timedOut: number
  answered: number
  unreachable: boolean
  ms: number
}

async function scanChunk(
  address: string,
  first: number,
  last: number,
  concurrency: number,
  dialTimeoutMs: number,
  abortWhenSilent: boolean,
): Promise<ChunkResult> {
  let lastOutput = ""
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await runPython(chunkScript(address, first, last, concurrency, dialTimeoutMs, abortWhenSilent))
    const output = result.output
    lastOutput = output
    const at = output.lastIndexOf(CHUNK_MARK)
    if (at < 0) continue
    const line = output.slice(at + CHUNK_MARK.length).split("\n")[0].trim()
    return JSON.parse(line) as ChunkResult
  }
  throw new Error(`Apple TV port scan produced no output (${first}-${last}, exit unknown): ${lastOutput.slice(-300)}`)
}

type DiscoveryWant = "manual" | "tunnel"

async function discoverManualPort(address: string, want: DiscoveryWant, options: ManualDiscoveryOptions): Promise<ManualPortDiscovery> {
  const ip = address.trim()
  const report = options.onProgress ?? (() => {})
  const cancelled = options.isCancelled ?? (() => false)
  const probeTimeoutMs = options.probeTimeoutMs ?? 2000
  const mdnsTimeoutMs = options.mdnsTimeoutMs ?? 1500
  const dialTimeoutMs = options.dialTimeoutMs ?? DIAL_TIMEOUT_MS
  let concurrency = options.concurrency ?? DIAL_CONCURRENCY
  const chunkSize = options.chunkSize ?? CHUNK_PORTS
  const total = PORT_LAST - PORT_FIRST + 1

  const cancelledResult = (): ManualPortDiscovery => ({ kind: "cancelled" })

  if (cancelled()) return cancelledResult()

  if (options.skipMdns !== true && !isOverlayAddress(ip)) {
    report({ stage: "mdns", percent: 0 })
    const announced = await discoverTvAt(ip, mdnsTimeoutMs).catch((): TvServiceInfo[] => [])
    for (const service of announced) {
      if (cancelled()) return cancelledResult()
      if (service.kind !== want || service.port <= 0) continue
      report({ stage: "probing", percent: 0 })
      const probe = await probeTvPort(ip, service.port, probeTimeoutMs)
      if (probe !== null && probe.kind === want) return { kind: "found", port: service.port, probe }
    }
  }

  let answeredAny = false
  for (let first = PORT_FIRST; first <= PORT_LAST; first += chunkSize) {
    if (cancelled()) return cancelledResult()
    const last = Math.min(first + chunkSize - 1, PORT_LAST)
    report({ stage: "scanning", percent: Math.floor(((first - PORT_FIRST) / total) * 100) })
    const chunk = await scanChunk(ip, first, last, concurrency, dialTimeoutMs, first === PORT_FIRST)
    if (cancelled()) return cancelledResult()
    if (chunk.unreachable && !answeredAny) return { kind: "unreachable" }
    if (chunk.answered > 0) answeredAny = true
    if (chunk.timedOut * 2 > chunk.dialed && concurrency > 16) concurrency = Math.max(16, Math.floor(concurrency / 2))
    const percent = Math.floor(((last - PORT_FIRST + 1) / total) * 100)
    if (chunk.ports.length > 0) {
      for (const port of chunk.ports) {
        if (cancelled()) return cancelledResult()
        report({ stage: "probing", percent })
        const probe = await probeTvPort(ip, port, probeTimeoutMs)
        if (probe !== null && probe.kind === want) return { kind: "found", port, probe }
      }
    }
    report({ stage: "scanning", percent })
  }

  return answeredAny ? { kind: "notFound" } : { kind: "unreachable" }
}

export function discoverManualPairingPort(address: string, options: ManualDiscoveryOptions = {}): Promise<ManualPortDiscovery> {
  return discoverManualPort(address, "manual", options)
}

export function discoverManualTunnelPort(address: string, options: ManualDiscoveryOptions = {}): Promise<ManualPortDiscovery> {
  return discoverManualPort(address, "tunnel", options)
}
