import { runPython } from "../util"

export type TvServiceKind = "tunnel" | "manual"

export interface TvServiceInfo {
  ip: string
  kind: TvServiceKind
  instance: string
  name: string
  identifier: string
  authTag: string
  model: string
  ver: string
  port: number
  host: string
  addrs: string[]
  ttl: number
  firstAnswerMs: number
}

export interface TvDiscoveryResult {
  devices: TvServiceInfo[]
  selfServices: TvServiceInfo[]
  localAddresses: string[]
  sent: number
  answers: number
}

const ADDRESSES_SCRIPT = `
import ctypes, socket

class IfAddrs(ctypes.Structure):
    pass

IfAddrs._fields_ = [
    ("ifa_next", ctypes.POINTER(IfAddrs)),
    ("ifa_name", ctypes.c_char_p),
    ("ifa_flags", ctypes.c_uint),
    ("ifa_addr", ctypes.c_void_p),
    ("ifa_netmask", ctypes.c_void_p),
    ("ifa_dstaddr", ctypes.c_void_p),
    ("ifa_data", ctypes.c_void_p),
]

libc = ctypes.CDLL(None)
head = ctypes.POINTER(IfAddrs)()
found = []
if libc.getifaddrs(ctypes.byref(head)) == 0:
    node = head
    while node:
        entry = node.contents
        name = entry.ifa_name.decode() if entry.ifa_name else ""
        if name.startswith("en") and entry.ifa_addr:
            family = ctypes.cast(entry.ifa_addr, ctypes.POINTER(ctypes.c_uint8))[1]
            if family == socket.AF_INET:
                raw = ctypes.string_at(entry.ifa_addr, 16)
                address = socket.inet_ntoa(raw[4:8])
                if address != "0.0.0.0" and address not in found:
                    found.append(address)
        node = entry.ifa_next
    libc.freeifaddrs(head)
print(",".join(found))
`

const HOST_NAME_SCRIPT = `
import ctypes

objc = ctypes.CDLL("/usr/lib/libobjc.A.dylib")
objc.objc_getClass.restype = ctypes.c_void_p
objc.objc_getClass.argtypes = [ctypes.c_char_p]
objc.sel_registerName.restype = ctypes.c_void_p
objc.sel_registerName.argtypes = [ctypes.c_char_p]

send = ctypes.CFUNCTYPE(ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)(("objc_msgSend", objc))
send_str = ctypes.CFUNCTYPE(ctypes.c_char_p, ctypes.c_void_p, ctypes.c_void_p)(("objc_msgSend", objc))

info = send(objc.objc_getClass(b"NSProcessInfo"), objc.sel_registerName(b"processInfo"))
host = send(info, objc.sel_registerName(b"hostName"))
print(send_str(host, objc.sel_registerName(b"UTF8String")).decode() if host else "")
`

function queryScript(hosts: string[], waitSeconds: number): string {
  return `
import json, select, socket, struct, time

HOSTS = ${JSON.stringify(hosts)}
WAIT = ${waitSeconds}

TYPE_A, TYPE_PTR, TYPE_TXT, TYPE_AAAA, TYPE_SRV = 1, 12, 16, 28, 33

def encode_name(name):
    out = b""
    for label in name.strip(".").split("."):
        if not label:
            continue
        raw = label.encode("utf-8")
        out += bytes([len(raw)]) + raw
    return out + b"\\x00"

def build_query(fqdns):
    header = struct.pack("!HHHHHH", 0, 0, len(fqdns), 0, 0, 0)
    body = b"".join(encode_name(fqdn) + struct.pack("!HH", TYPE_PTR, 1) for fqdn in fqdns)
    return header + body

def read_name(data, pos):
    labels = []
    jumped = False
    next_pos = pos
    steps = 0
    while steps < 64 and pos < len(data):
        steps += 1
        n = data[pos]
        if n == 0:
            pos += 1
            if not jumped:
                next_pos = pos
            break
        if n & 0xC0 == 0xC0:
            ptr = ((n & 0x3F) << 8) | data[pos + 1]
            if not jumped:
                next_pos = pos + 2
            jumped = True
            pos = ptr
            continue
        labels.append(data[pos + 1:pos + 1 + n].decode("utf-8", "replace"))
        pos += 1 + n
        if not jumped:
            next_pos = pos
    return ".".join(labels), next_pos

def parse_txt(data):
    items = []
    i = 0
    while i < len(data):
        n = data[i]
        i += 1
        if i + n > len(data):
            break
        items.append(data[i:i + n].decode("utf-8", "replace"))
        i += n
    return items

def parse_message(data):
    if len(data) < 12:
        return []
    _, _, qd, an, ns, ar = struct.unpack("!HHHHHH", data[:12])
    pos = 12
    for _ in range(qd):
        _, pos = read_name(data, pos)
        pos += 4
    records = []
    for _ in range(an + ns + ar):
        if pos + 10 > len(data):
            break
        name, pos = read_name(data, pos)
        if pos + 10 > len(data):
            break
        rtype, rclass, ttl, rdlen = struct.unpack("!HHIH", data[pos:pos + 10])
        pos += 10
        start = pos
        end = pos + rdlen
        if end > len(data):
            break
        rec = {"name": name, "type": rtype, "ttl": ttl}
        if rtype == TYPE_PTR:
            rec["ptr"], _ = read_name(data, start)
        elif rtype == TYPE_SRV and rdlen >= 7:
            rec["port"] = struct.unpack("!H", data[start + 4:start + 6])[0]
            rec["target"], _ = read_name(data, start + 6)
        elif rtype == TYPE_TXT:
            rec["txt"] = parse_txt(data[start:end])
        elif rtype == TYPE_A and rdlen == 4:
            rec["addr"] = socket.inet_ntoa(data[start:end])
        elif rtype == TYPE_AAAA and rdlen == 16:
            rec["addr"] = socket.inet_ntop(socket.AF_INET6, data[start:end])
        records.append(rec)
        pos = end
    return records

sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sock.setblocking(False)
packet = build_query(["_remotepairing._tcp.local", "_remotepairing-manual-pairing._tcp.local"])
sent = 0
for host in HOSTS:
    for attempt in range(50):
        try:
            sock.sendto(packet, (host, 5353))
            sent += 1
            break
        except OSError:
            time.sleep(0.002)

started = time.time()
responses = []
deadline = started + WAIT
while time.time() < deadline:
    ready, _, _ = select.select([sock], [], [], 0.05)
    if not ready:
        continue
    try:
        data, addr = sock.recvfrom(8192)
    except (BlockingIOError, OSError):
        continue
    records = parse_message(data)
    if records:
        responses.append({"ms": int((time.time() - started) * 1000), "ip": addr[0], "records": records})
sock.close()
print("TVJSON:" + json.dumps({"sent": sent, "responses": responses}))
`
}

async function run(script: string): Promise<string> {
  const result = await runPython(script)
  return result.output.trim()
}

export async function localAddresses(): Promise<string[]> {
  const text = await run(ADDRESSES_SCRIPT)
  return text.split(",").map(line => line.trim()).filter(address => /^\d+\.\d+\.\d+\.\d+$/.test(address))
}

export async function localHostName(): Promise<string> {
  return (await run(HOST_NAME_SCRIPT)).trim()
}

const TYPE_PTR = 12
const TYPE_TXT = 16
const TYPE_SRV = 33
const TYPE_A = 1

interface RawRecord {
  name: string
  type: number
  ttl: number
  ptr?: string
  port?: number
  target?: string
  txt?: string[]
  addr?: string
}

interface RawResponse {
  ms: number
  ip: string
  records: RawRecord[]
}

interface SweepResult {
  sent: number
  responses: RawResponse[]
}

function subnetHosts(local: string[]): string[] {
  const hosts: string[] = []
  const seen = new Set<string>()
  for (const address of local) {
    if (address.startsWith("127.") || address.startsWith("169.254.")) continue
    const parts = address.split(".")
    if (parts.length !== 4) continue
    const prefix = parts.slice(0, 3).join(".")
    for (let n = 1; n <= 254; n++) {
      const candidate = `${prefix}.${n}`
      if (seen.has(candidate)) continue
      seen.add(candidate)
      hosts.push(candidate)
    }
  }
  return hosts
}

async function sweepHosts(hosts: string[], timeoutMs: number): Promise<SweepResult> {
  if (hosts.length === 0) return { sent: 0, responses: [] }
  const output = await run(queryScript(hosts, timeoutMs / 1000))
  const marker = "TVJSON:"
  const at = output.lastIndexOf(marker)
  if (at < 0) throw new Error("Apple TV 掃描沒有輸出")
  const line = output.slice(at + marker.length).split("\n")[0].trim()
  return JSON.parse(line) as SweepResult
}

function servicesFromResponses(sweep: SweepResult): TvServiceInfo[] {
  const byIp = new Map<string, { at: number, records: RawRecord[] }[]>()
  for (const response of sweep.responses) {
    const list = byIp.get(response.ip) ?? []
    list.push({ at: response.ms, records: response.records })
    byIp.set(response.ip, list)
  }

  const services: TvServiceInfo[] = []
  for (const [ip, groups] of byIp) {
    const merged: RawRecord[] = []
    for (const group of groups) merged.push(...group.records)
    const firstAnswerMs = Math.min(...groups.map(group => group.at))
    const kinds: { kind: TvServiceKind, typeName: string }[] = [
      { kind: "tunnel", typeName: "_remotepairing._tcp" },
      { kind: "manual", typeName: "_remotepairing-manual-pairing._tcp" },
    ]
    for (const { kind, typeName } of kinds) {
      const ptr = merged.find(record => record.type === TYPE_PTR && record.ptr !== undefined && record.ptr.includes(typeName))
      if (ptr === undefined || ptr.ptr === undefined) continue
      const instance = ptr.ptr
      const srv = merged.find(record => record.type === TYPE_SRV && record.name === instance)
      const txt = merged.find(record => record.type === TYPE_TXT && record.name === instance)
      const kv: Record<string, string> = {}
      for (const item of txt?.txt ?? []) {
        const eq = item.indexOf("=")
        if (eq > 0) kv[item.slice(0, eq)] = item.slice(eq + 1)
      }
      const host = srv?.target ?? ""
      const addrs: string[] = []
      for (const record of merged) {
        if (record.type === TYPE_A && record.addr !== undefined && record.name === host) addrs.push(record.addr)
      }
      if (addrs.length === 0) addrs.push(ip)
      services.push({
        ip,
        kind,
        instance,
        name: kv.name ?? instance.split(".")[0],
        identifier: kv.identifier ?? "",
        authTag: kv.authTag ?? "",
        model: kv.model ?? "",
        ver: kv.ver ?? "",
        port: srv?.port ?? 0,
        host,
        addrs,
        ttl: ptr.ttl,
        firstAnswerMs,
      })
    }
  }
  return services
}

export async function discoverTvs(timeoutMs = 1200): Promise<TvDiscoveryResult> {
  const local = await localAddresses()
  const localSet = new Set(local)
  const sweep = await sweepHosts(subnetHosts(local), timeoutMs)
  const services = servicesFromResponses(sweep)
  return {
    devices: services.filter(service => !localSet.has(service.ip)),
    selfServices: services.filter(service => localSet.has(service.ip)),
    localAddresses: local,
    sent: sweep.sent,
    answers: sweep.responses.length,
  }
}

export async function discoverTvAt(address: string, timeoutMs = 800): Promise<TvServiceInfo[]> {
  const sweep = await sweepHosts([address], timeoutMs)
  return servicesFromResponses(sweep).filter(service => service.ip === address)
}
