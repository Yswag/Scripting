// Advertising a service the Bonjour API refuses to publish.
//
// `NSBonjourServices` decides which types `Bonjour.publish` and libdns_sd may register, and
// mDNSResponder rejects every other type (-65555) no matter which layer asks. The socket layer is
// not bound by that list, but multicast on the Wi-Fi interface is (ENETUNREACH without the
// entitlement), so the records go out on loopback — which mDNSResponder reads like any other
// interface, and which is the same daemon a client on this device browses through.
//
// The device only dials when the SRV target is a name mDNSResponder itself owns (`li.local`), with
// no A record of ours to compete with it: the address then resolves from the daemon's own record.
// Records are built here rather than in Python so the wire format can be tested without sockets.
import { pythonHosted, runPython, toBase64, type PythonResult, type PythonRunner } from "../util"

export const MDNS_GROUP = "224.0.0.251"
export const MDNS_PORT = 5353

const TYPE_A = 1
const TYPE_PTR = 12
const TYPE_TXT = 16
const TYPE_SRV = 33
const CLASS_IN_CACHE_FLUSH = 0x8001
const CLASS_IN = 0x0001

export interface MdnsService {
  /** The instance name, which is what a browser matches on. */
  name: string
  /** Service type without a trailing dot: `_remotepairing-pairable-host._tcp`. */
  type: string
  port: number
  txtRecord: Record<string, string>
  /**\n   * Where the A records point. Loopback by default: the device and the listener are the same
   * machine here. Pass the Wi-Fi address when the device will only dial a routed address.
   */
  addresses?: string[]
  /**
   * Overrides the SRV target. Pointing it at the device's own Bonjour name (`li.local`) makes the
   * address resolve through mDNSResponder's own record instead of one we publish.
   */
  hostName?: string
  /**
   * Extra places to send the same announcement, by unicast. Multicast on the Wi-Fi interface is
   * refused without an entitlement, but a unicast datagram to this phone's own 5353 is read by
   * mDNSResponder and attributed to that interface, which is what a browser scoped to the LAN needs.
   */
  unicast?: string[]
}

export interface MdnsStats {
  /** Queries for this type that arrived while the advertisement was up. */
  queries: number
  /** Answers sent in reply. */
  answers: number
}

export interface MdnsPublication {
  name: string
  type: string
  port: number
  stats(): MdnsStats
  stop(): void
}

/**
 * What the last responder left announced: a goodbye for the service, and where it was being sent
 * (BariStore keeps this in `live.json`). A run that was killed cannot send its own goodbye, so its
 * records go on pointing at a closed port for the whole TTL unless the next run withdraws them.
 */
export interface LiveRecord {
  /** Base64 of the TTL-0 announcement. */
  goodbye: string
  unicast: string[]
}

/** The live record as it was written; anything else is null. */
export function parseLiveRecord(text: string): LiveRecord | null {
  let value: any
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (value === null || typeof value !== "object" || typeof value.goodbye !== "string" || value.goodbye === "") return null
  const unicast = Array.isArray(value.unicast)
    ? value.unicast.filter((address: unknown): address is string =>
      typeof address === "string" && /^\d+\.\d+\.\d+\.\d+$/.test(address))
    : []
  return { goodbye: value.goodbye, unicast }
}

// MARK: - wire format

class Writer {
  private readonly bytes: number[] = []

  u8(...values: number[]): this {
    for (const value of values) this.bytes.push(value & 0xff)
    return this
  }

  u16(value: number): this {
    return this.u8((value >> 8) & 0xff, value & 0xff)
  }

  u32(value: number): this {
    return this.u8((value >>> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff)
  }

  raw(bytes: Uint8Array): this {
    for (const byte of bytes) this.bytes.push(byte)
    return this
  }

  take(): Uint8Array {
    return new Uint8Array(this.bytes)
  }
}

/** A DNS name as length-prefixed labels. Empty labels (`a..b`) are dropped, as in a browser. */
export function dnsName(name: string): Uint8Array {
  const writer = new Writer()
  for (const label of name.split(".")) {
    if (label.length === 0) continue
    const bytes = new TextEncoder().encode(label)
    if (bytes.length > 63) throw new Error(`mdns: label "${label}" is ${bytes.length} bytes, over 63`)
    writer.u8(bytes.length).raw(bytes)
  }
  return writer.u8(0).take()
}

/** `_x._tcp` and `_x._tcp.` both name `_x._tcp.local`. */
export function serviceTypeName(type: string): string {
  const bare = type.replace(/\.+$/, "")
  return bare.endsWith(".local") ? bare : `${bare}.local`
}

/** The instance's own name: PTR points here, SRV and TXT are recorded under it. */
export function serviceInstanceName(service: MdnsService): string {
  return `${service.name}.${serviceTypeName(service.type)}`
}

/** The SRV target: the device's own host name when one is given, otherwise derived from the instance. */
export function serviceHostName(service: MdnsService): string {
  if (service.hostName !== undefined && service.hostName.length > 0) return service.hostName
  const slug = service.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")
  return `${slug.length === 0 ? "rpp" : slug}.local`
}

function txtBody(txtRecord: Record<string, string>): Uint8Array {
  const writer = new Writer()
  for (const [key, value] of Object.entries(txtRecord)) {
    const entry = new TextEncoder().encode(`${key}=${value}`)
    if (entry.length > 255 || key.length === 0) {
      throw new Error(`mdns: txt entry "${key}" is ${entry.length} bytes, over 255`)
    }
    writer.u8(entry.length).raw(entry)
  }
  const body = writer.take()
  if (body.length > 1300) throw new Error(`mdns: txt record is ${body.length} bytes, over 1300`)
  return body
}

function record(name: string, type: number, rdata: Uint8Array, flush: boolean, ttl: number): Uint8Array {
  return new Writer()
    .raw(dnsName(name))
    .u16(type)
    .u16(flush ? CLASS_IN_CACHE_FLUSH : CLASS_IN)
    .u32(ttl)
    .u16(rdata.length)
    .raw(rdata)
    .take()
}

function message(answers: Uint8Array[], additionals: Uint8Array[]): Uint8Array {
  return new Writer()
    .u16(0)
    .u16(0x8400)
    .u16(0)
    .u16(answers.length)
    .u16(0)
    .u16(additionals.length)
    .raw(concat(answers))
    .raw(concat(additionals))
    .take()
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function addressRecords(service: MdnsService, ttl: number): Uint8Array[] {
  const host = serviceHostName(service)
  const addresses = service.addresses ?? ["127.0.0.1"]
  if (addresses.length === 0) return []
  return addresses.map(address => {
    const parts = address.split(".").map(part => Number(part))
    if (parts.length !== 4 || parts.some(octet => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
      throw new Error(`mdns: "${address}" is not an IPv4 address`)
    }
    return record(host, TYPE_A, new Uint8Array(parts), true, ttl)
  })
}

/** The unsolicited response that carries the service: PTR, SRV and TXT, plus the A records. */
export function mdnsAnnouncement(service: MdnsService, ttl = 120): Uint8Array {
  const instance = serviceInstanceName(service)
  const host = serviceHostName(service)
  if (!Number.isInteger(service.port) || service.port < 1 || service.port > 65535) {
    throw new Error(`mdns: port ${service.port} is out of range`)
  }

  const srv = new Writer().u16(0).u16(0).u16(service.port).raw(dnsName(host)).take()
  const answers = [
    record(serviceTypeName(service.type), TYPE_PTR, dnsName(instance), false, ttl),
    record(instance, TYPE_SRV, srv, true, ttl),
    record(instance, TYPE_TXT, txtBody(service.txtRecord), true, ttl),
  ]
  return message(answers, addressRecords(service, ttl))
}

/**
 * The address on its own. An A record that only rides along as an additional is not something a
 * resolver will hand out, and a browser that cannot resolve the SRV target never dials.
 */
export function mdnsAddressAnswer(service: MdnsService, ttl = 120): Uint8Array {
  return message(addressRecords(service, ttl), [])
}

/** The host name a resolver looks up before it can reach us. */
export function mdnsHostMatch(service: MdnsService): Uint8Array {
  return dnsName(serviceHostName(service))
}

/** A PTR question for the type — what a browser sends before it can find anything. */
export function mdnsQuery(type: string): Uint8Array {
  return new Writer()
    .u16(0)
    .u16(0)
    .u16(1)
    .u16(0)
    .u16(0)
    .u16(0)
    .raw(dnsName(serviceTypeName(type)))
    .u16(TYPE_PTR)
    .u16(CLASS_IN)
    .take()
}

/** The bytes a query for this type must contain, for the responder to answer it. */
export function mdnsTypeMatch(type: string): Uint8Array {
  return dnsName(serviceTypeName(type))
}

// MARK: - the responder

function responderScript(options: {
  announcement: Uint8Array
  goodbye: Uint8Array
  addresses: Uint8Array
  match: Uint8Array
  hostMatch: Uint8Array
  unicast: string[]
  stopPath: string
  statusPath: string
  livePath: string
  /** Base64 of the goodbye the last run left behind, and where it was sent. */
  withdraw: string
  withdrawUnicast: string[]
  lifetimeMs: number
}): string {
  return `
import base64, json, os, socket, struct, time

ANNOUNCE = base64.b64decode("${toBase64(options.announcement)}")
GOODBYE = base64.b64decode("${toBase64(options.goodbye)}")
ADDRESS = base64.b64decode("${toBase64(options.addresses)}")
MATCH = base64.b64decode("${toBase64(options.match)}")
HOST_MATCH = base64.b64decode("${toBase64(options.hostMatch)}")
UNICAST = ${JSON.stringify(options.unicast)}
WITHDRAW = base64.b64decode("${options.withdraw}")
WITHDRAW_UNICAST = ${JSON.stringify(options.withdrawUnicast)}
STOP = ${JSON.stringify(options.stopPath)}
STATUS = ${JSON.stringify(options.statusPath)}
LIVE = ${JSON.stringify(options.livePath)}
LIFETIME = ${(options.lifetimeMs / 1000).toFixed(1)}
GROUP, PORT = "${MDNS_GROUP}", ${MDNS_PORT}

sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
if hasattr(socket, "SO_REUSEPORT"):
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
    except OSError:
        pass
try:
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
except OSError:
    pass
try:
    sock.bind(("0.0.0.0", PORT))
except OSError:
    with open(STATUS, "w") as handle:
        json.dump({"bound": False, "queries": 0, "answers": 0}, handle)
    raise SystemExit(0)
sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP,
               struct.pack("4s4s", socket.inet_aton(GROUP), socket.inet_aton("127.0.0.1")))
sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton("127.0.0.1"))
sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 255)
sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_LOOP, 1)
sock.settimeout(0.2)

queries = 0
answers = 0
last_announce = 0.0
last_report = 0.0
deadline = time.time() + LIFETIME

def send(packet, unicast=None):
    sent = False
    try:
        sock.sendto(packet, (GROUP, PORT))
        sent = True
    except OSError:
        pass
    for target in (UNICAST if unicast is None else unicast):
        try:
            sock.sendto(packet, (target, PORT))
            sent = True
        except OSError:
            pass
    return sent

def publish():
    send(ANNOUNCE)
    return send(ADDRESS)

def report(force=False):
    global last_report
    now = time.time()
    if not force and now - last_report < 0.5:
        return
    last_report = now
    try:
        with open(STATUS, "w") as handle:
            json.dump({"bound": True, "queries": queries, "answers": answers}, handle)
    except OSError:
        pass

report(True)

if WITHDRAW:
    for _ in range(3):
        send(WITHDRAW, WITHDRAW_UNICAST)
        time.sleep(0.15)

try:
    with open(LIVE, "w") as handle:
        json.dump({"goodbye": base64.b64encode(GOODBYE).decode(), "unicast": UNICAST}, handle)
except OSError:
    pass

while time.time() < deadline and not os.path.exists(STOP):
    now = time.time()
    if now - last_announce >= 2.0:
        publish()
        last_announce = now
    try:
        data, _ = sock.recvfrom(9000)
    except socket.timeout:
        continue
    except OSError:
        break
    if len(data) < 12 or data == ANNOUNCE:
        continue
    if struct.unpack(">H", data[2:4])[0] & 0x8000:
        continue
    if MATCH in data:
        queries += 1
        if send(ANNOUNCE):
            answers += 1
        report()
    elif HOST_MATCH in data:
        queries += 1
        if send(ADDRESS):
            answers += 1
        report()

for _ in range(3):
    send(GOODBYE)
    time.sleep(0.15)
try:
    with open(LIVE) as handle:
        left = json.load(handle)
    if left.get("goodbye") == base64.b64encode(GOODBYE).decode():
        os.remove(LIVE)
except (OSError, ValueError):
    pass
report(True)
sock.close()
`
}

function defaultRunner(): PythonRunner | null {
  if (pythonHosted()) return runPython
  const python: any = (globalThis as any).Python
  return typeof python?.run === "function" ? runPython : null
}

function manager(): any {
  const value: any = (globalThis as any).FileManager
  if (value === undefined) throw new Error("mdns: this build has no FileManager")
  return value
}

/** A responder from an earlier run still holds 5353 until its lifetime ends; tell it to go. */
function stopStaleResponders(store: any, directory: string): void {
  let names: string[] = []
  try {
    names = (store.readDirectorySync(directory) as string[]) ?? []
  } catch {
    return
  }
  for (const name of names) {
    if (!/^mdns-.*\.status\.json$/.test(name)) continue
    const stem = name.replace(/\.status\.json$/, "")
    try { store.writeAsStringSync(`${directory}/${stem}.stop`, "stop") } catch { /* gone already */ }
  }
}

/** The record a killed run left behind, or null when it ended cleanly. */
function readLiveRecord(store: any, path: string): LiveRecord | null {
  try {
    if (store.existsSync(path) !== true) return null
    return parseLiveRecord(String(store.readAsStringSync(path) ?? ""))
  } catch {
    return null
  }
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

/**
 * The device's own Bonjour host name (`li.local`). A record under this name belongs to
 * mDNSResponder, so the SRV target resolves on the interfaces that matter without us publishing an
 * address record of our own — which is what makes the device dial.
 */
export async function localHostName(run: PythonRunner | null = defaultRunner()): Promise<string> {
  if (run === null) throw new Error("mdns: cannot read the device's Bonjour name, Python is unavailable in this run")
  let result: PythonResult
  try {
    result = await run(HOST_NAME_SCRIPT)
  } catch (e) {
    throw new Error(`mdns: cannot read the device's Bonjour name, Python failed: ${e instanceof Error ? e.message : String(e)}`)
  }
  const output: string = String(result.output ?? "").trim()
  if (result.exitCode !== 0) {
    const reason: string = result.cancelled === true ? "cancelled" : result.timedOut === true ? "timed out" : `exit ${result.exitCode}`
    throw new Error(`mdns: cannot read the device's Bonjour name, Python failed (${reason}): ${output.slice(-200)}`)
  }
  if (output.length === 0) throw new Error("mdns: the system returned an empty host name")
  if (!/\.local$/i.test(output)) {
    throw new Error(`mdns: the system host name is ${JSON.stringify(output.slice(0, 200))}, not a .local name`)
  }
  return output
}

export async function localNetworkAddresses(run: PythonRunner | null = defaultRunner()): Promise<string[]> {
  if (run === null) return []
  try {
    const result = await run(ADDRESSES_SCRIPT)
    return String(result.output ?? "").trim().split(",").filter(address => /^\d+\.\d+\.\d+\.\d+$/.test(address))
  } catch {
    return []
  }
}

/**
 * Binds the advertisement. The Python side runs until `stop()` (or its lifetime), announcing every
 * two seconds, answering every query for the type, and withdrawing the records (TTL 0) before it
 * exits — otherwise the next attempt inherits a cached SRV that points at a dead port.
 */
export async function publishMdnsService(
  service: MdnsService, run: PythonRunner | null = defaultRunner(), lifetimeMs = 3 * 60_000,
): Promise<MdnsPublication> {
  if (run === null) throw new Error("mdns: advertising needs Python, which this run does not have free")
  const announcement = mdnsAnnouncement(service)
  const goodbye = mdnsAnnouncement(service, 0)
  const addresses = mdnsAddressAnswer(service)
  const match = mdnsTypeMatch(service.type)
  const hostMatch = mdnsHostMatch(service)

  const store = manager()
  const directory = `${store.temporaryDirectory}/sideinstaller`
  if (store.existsSync(directory) !== true) store.createDirectorySync(directory, true)
  stopStaleResponders(store, directory)
  const stem = `${directory}/mdns-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`
  const stopPath = `${stem}.stop`
  const statusPath = `${stem}.status.json`
  const livePath = `${directory}/mdns-live.json`
  const previous = readLiveRecord(store, livePath)

  const finished = run(responderScript({
    announcement, goodbye, addresses, match, hostMatch, unicast: service.unicast ?? [],
    stopPath, statusPath, livePath,
    withdraw: previous?.goodbye ?? "", withdrawUnicast: previous?.unicast ?? [],
    lifetimeMs,
  }))
    .catch(() => null)

  const bound = await new Promise<boolean>(resolve => {
    const started = Date.now()
    const poll = () => {
      try {
        if (store.existsSync(statusPath) === true) {
          const parsed: any = JSON.parse(String(store.readAsStringSync(statusPath) ?? "{}"))
          resolve(parsed.bound === true)
          return
        }
      } catch {
      }
      if (Date.now() - started > 5000) { resolve(false); return }
      setTimeout(poll, 100)
    }
    poll()
  })
  if (!bound) {
    try { store.writeAsStringSync(stopPath, "stop") } catch { /* nothing to stop */ }
    throw new Error("mdns: cannot listen on port 5353 — another responder still holds it")
  }
  let stopped = false

  return {
    name: service.name,
    type: service.type.replace(/\.+$/, ""),
    port: service.port,
    stats(): MdnsStats {
      try {
        if (store.existsSync(statusPath) !== true) return { queries: 0, answers: 0 }
        const parsed: any = JSON.parse(String(store.readAsStringSync(statusPath) ?? "{}"))
        return { queries: Number(parsed.queries ?? 0), answers: Number(parsed.answers ?? 0) }
      } catch {
        return { queries: 0, answers: 0 }
      }
    },
    stop(): void {
      if (stopped) return
      stopped = true
      try { store.writeAsStringSync(stopPath, "stop") } catch { /* the run already ended */ }
      void finished.then(() => {
        for (const path of [stopPath, statusPath]) {
          try { if (store.existsSync(path) === true) store.removeSync(path) } catch { /* gone already */ }
        }
      })
    },
  }
}
