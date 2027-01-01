import { runPython } from "../util"
import { discoverTvAt, probeTvPort, TV_TUNNEL_PORT, type TvPortProbe, type TvServiceKind } from "../tv-probe"
export { askTvPort, deviceInfoFromKvs, probeTvPort, type TvPortAnswer, type TvPortProbe, type TvProbePeer } from "../tv-probe"

export interface OpenPortsOptions {
  first?: number
  last?: number
  concurrency?: number
  timeoutMs?: number
}

export interface OpenPortsResult {
  ports: number[]
  timedOut: number
  elapsedMs: number
}

export interface ScanTvPortsOptions extends OpenPortsOptions {
  want?: TvServiceKind | "any"
  probeTimeoutMs?: number
  mdnsTimeoutMs?: number
  deep?: boolean
  onStep?: (message: string) => void
}

export interface TvScanResult {
  probes: TvPortProbe[]
  openPorts: number[]
  fullScan: boolean
  elapsedMs: number
}

const OPEN_PORTS_MARK = "TVSCAN:"

function openPortsScript(address: string, first: number, last: number, concurrency: number, timeoutMs: number): string {
  return `
import errno, json, random, selectors, socket, time

HOST = ${JSON.stringify(address)}
FIRST = ${first}
LAST = ${last}
WINDOW = ${concurrency}
TIMEOUT = ${timeoutMs / 1000}

ports = list(range(FIRST, LAST + 1))
random.shuffle(ports)
selector = selectors.DefaultSelector()
inflight = {}
open_ports = []
timed_out = 0
started = time.time()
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
            sock.close()
        elif code in (errno.EINPROGRESS, errno.EWOULDBLOCK, errno.EALREADY):
            selector.register(sock, selectors.EVENT_WRITE, port)
            inflight[sock] = time.time()
        else:
            sock.close()
    if not inflight:
        continue
    for key, _ in selector.select(0.02):
        sock = key.fileobj
        if sock.getsockopt(socket.SOL_SOCKET, socket.SO_ERROR) == 0:
            open_ports.append(key.data)
        close(sock)
    now = time.time()
    for sock, at in list(inflight.items()):
        if now - at > TIMEOUT:
            timed_out += 1
            close(sock)
selector.close()
print(${JSON.stringify(OPEN_PORTS_MARK)} + json.dumps({"ports": sorted(set(open_ports)), "timedOut": timed_out, "ms": int((time.time() - started) * 1000)}))
`
}

export async function scanOpenPorts(address: string, options: OpenPortsOptions = {}): Promise<OpenPortsResult> {
  const first = options.first ?? 49152
  const last = options.last ?? 65535
  const concurrency = options.concurrency ?? 32
  const timeoutMs = options.timeoutMs ?? 250
  const result = await runPython(openPortsScript(address, first, last, concurrency, timeoutMs))
  const output = result.output
  const at = output.lastIndexOf(OPEN_PORTS_MARK)
  if (at < 0) throw new Error(`Apple TV port scan produced no output (exit ${result.exitCode}): ${output.slice(-300)}`)
  const line = output.slice(at + OPEN_PORTS_MARK.length).split("\n")[0].trim()
  const parsed = JSON.parse(line) as { ports: number[], timedOut?: number, ms: number }
  return { ports: parsed.ports, timedOut: parsed.timedOut ?? 0, elapsedMs: parsed.ms }
}

export async function scanTvPorts(address: string, options: ScanTvPortsOptions = {}): Promise<TvScanResult> {
  const started = Date.now()
  const want = options.want ?? "any"
  const probeTimeoutMs = options.probeTimeoutMs ?? 2000
  const say = options.onStep ?? (() => {})
  const probes: TvPortProbe[] = []
  const satisfied = (): boolean => want === "any"
    ? probes.some(probe => probe.kind !== "other")
    : probes.some(probe => probe.kind === want)

  const record = (probe: TvPortProbe | null): void => {
    if (probe === null || probe.kind === "other") return
    if (probes.some(existing => existing.port === probe.port)) return
    probes.push(probe)
    say(`port ${probe.port} answered as ${probe.kind}`)
  }

  const announced = await discoverTvAt(address, options.mdnsTimeoutMs ?? 800).catch(() => [])
  for (const service of announced) {
    if (service.port <= 0) continue
    record(await probeTvPort(address, service.port, probeTimeoutMs))
    if (satisfied()) return { probes, openPorts: announced.map(service => service.port), fullScan: false, elapsedMs: Date.now() - started }
  }

  record(await probeTvPort(address, TV_TUNNEL_PORT, probeTimeoutMs))
  if (satisfied()) {
    return { probes, openPorts: [TV_TUNNEL_PORT], fullScan: false, elapsedMs: Date.now() - started }
  }
  if (options.deep !== true) {
    return { probes, openPorts: [], fullScan: false, elapsedMs: Date.now() - started }
  }

  say("scanning 49152-65535 gently")
  const open = await scanOpenPorts(address, options)
  say(`the scan found ${open.ports.length} open ports in ${open.elapsedMs} ms (${open.timedOut} timed out)`)
  for (const port of open.ports) {
    record(await probeTvPort(address, port, probeTimeoutMs))
    if (satisfied()) break
  }
  return { probes, openPorts: open.ports, fullScan: true, elapsedMs: Date.now() - started }
}
