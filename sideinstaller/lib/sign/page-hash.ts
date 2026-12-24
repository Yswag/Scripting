import { hashWithPython, parseStreamingDigest, readFileChunks, temporaryRoot, toBase64, toHex, type Bytes, type FileDigests } from "../util"
import type { SignaturePlan } from "./attach"
import { DEFAULT_PAGE_SIZE_LOG2 } from "./signature"
import type { CodeSlots } from "./writer"

const PAGE_BYTES = 1 << DEFAULT_PAGE_SIZE_LOG2
const PIECE_BYTES = 128 * 1024
const PREFIX_PIECE_BYTES = 4 * 1024 * 1024
const STATE_BYTES = 256
const SHA1_BYTES = 20
const SHA256_BYTES = 32

export interface UnfinishedDigest {
  hashed: number
  sha1: Bytes
  sha256: Bytes
}

export interface HashedPages {
  slots: CodeSlots
  prefix: UnfinishedDigest
}

const COMMON = `
import base64, collections, ctypes, itertools, os, threading
def begun(name, size):
    lib = ctypes.CDLL(None)
    begin, add, end = (getattr(lib, "CC_%s_%s" % (name, step)) for step in ("Init", "Update", "Final"))
    add.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32]
    return begin, add, end, ctypes.create_string_buffer(${STATE_BYTES}), ctypes.create_string_buffer(size)
def fill(fd, view, at):
    done = 0
    while done < len(view):
        count = os.preadv(fd, [view[done:]], at + done)
        if count == 0:
            raise EOFError("the file ends at %d" % (at + done))
        done += count
ALGORITHMS = (("SHA1", ${SHA1_BYTES}), ("SHA256", ${SHA256_BYTES}))
`

export function pageHashScript(path: string, output: string, plan: Pick<SignaturePlan, "head" | "codeLimit" | "zeroFrom">): string {
  return `${COMMON}
PAGE, PIECE, PREFIX_PIECE = ${PAGE_BYTES}, ${PIECE_BYTES}, ${PREFIX_PIECE_BYTES}
limit, zero_from = ${plan.codeLimit}, ${plan.zeroFrom}
head = base64.b64decode(${JSON.stringify(toBase64(plan.head))})
fd = os.open(${JSON.stringify(path)}, os.O_RDONLY)
states, failures = {}, []
def load(view, at):
    kept = max(0, min(len(view), zero_from - at))
    fill(fd, view[:kept], at)
    view[kept:] = bytes(len(view) - kept)
    if at < len(head):
        part = head[at:at + len(view)]
        view[:len(part)] = part
def hash_prefix(name, size):
    try:
        begin, add, _, state, _ = begun(name, size)
        buffer = ctypes.create_string_buffer(PREFIX_PIECE)
        view = memoryview(buffer).cast("B")
        begin(state)
        for at in range(0, zero_from, PREFIX_PIECE):
            length = min(PREFIX_PIECE, zero_from - at)
            load(view[:length], at)
            add(state, buffer, length)
        states[name] = state.raw
    except Exception as problem:
        failures.append(problem)
def hash_pages():
    lib = ctypes.PyDLL(None)
    slots = []
    for name, size in ALGORITHMS:
        function = getattr(lib, "CC_" + name)
        function.argtypes, function.restype = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p], ctypes.c_void_p
        slots.append((function, size, ctypes.create_string_buffer(-(-limit // PAGE) * size)))
    buffer = ctypes.create_string_buffer(PIECE)
    view, base = memoryview(buffer).cast("B"), ctypes.addressof(buffer)
    for at in range(0, limit, PIECE):
        length = min(PIECE, limit - at)
        load(view[:length], at)
        whole, rest = divmod(length, PAGE)
        for function, size, out in slots:
            to = ctypes.addressof(out) + at // PAGE * size
            collections.deque(map(function, range(base, base + whole * PAGE, PAGE), itertools.repeat(PAGE), range(to, to + whole * size, size)), maxlen=0)
            if rest:
                function(base + whole * PAGE, rest, to + whole * size)
    return [out for _, _, out in slots]
crew = []
try:
    for task in ALGORITHMS:
        thread = threading.Thread(target=hash_prefix, args=task, daemon=True)
        try:
            thread.start()
            crew.append(thread)
        except RuntimeError:
            hash_prefix(*task)
    slots = hash_pages()
finally:
    for thread in crew:
        thread.join()
    os.close(fd)
if failures:
    raise failures[0]
with open(${JSON.stringify(output)}, "wb") as handle:
    for part in slots + [states[name] for name, _ in ALGORITHMS]:
        handle.write(part)
`
}

export function finishDigestScript(path: string, prefix: UnfinishedDigest): string {
  return `${COMMON}
states = {"SHA1": bytes.fromhex("${toHex(prefix.sha1)}"), "SHA256": bytes.fromhex("${toHex(prefix.sha256)}")}
hashes = []
for name, size in ALGORITHMS:
    _, add, end, state, out = begun(name, size)
    ctypes.memmove(state, states[name], ${STATE_BYTES})
    hashes.append((add, end, state, out))
buffer = ctypes.create_string_buffer(${PIECE_BYTES})
view = memoryview(buffer).cast("B")
fd = os.open(${JSON.stringify(path)}, os.O_RDONLY)
try:
    size = os.fstat(fd).st_size
    for at in range(${prefix.hashed}, size, ${PIECE_BYTES}):
        length = min(${PIECE_BYTES}, size - at)
        fill(fd, view[:length], at)
        for add, _, state, _ in hashes:
            add(state, buffer, length)
finally:
    os.close(fd)
for _, end, state, out in hashes:
    end(out, state)
print(*(out.raw.hex() for _, _, _, out in hashes))
`
}

let outputs = 0

function readWhole(path: string, length: number): Bytes {
  const bytes = new Uint8Array(length)
  let at = 0
  for (const chunk of readFileChunks(path)) {
    if (at + chunk.length > length) throw new Error(`sign: the page hashes are longer than ${length} bytes`)
    bytes.set(chunk, at)
    at += chunk.length
  }
  if (at !== length) throw new Error(`sign: the page hashes are ${at} bytes, not ${length}`)
  return bytes
}

export async function hashPages(path: string, plan: SignaturePlan): Promise<HashedPages> {
  const files: any = (globalThis as any).FileManager
  const folder = temporaryRoot()
  files.createDirectorySync(folder, true)
  const output = `${folder}/page-hashes-${Date.now()}-${outputs++}.bin`
  try {
    await hashWithPython(path, pageHashScript(path, output, plan))
    const count = Math.ceil(plan.codeLimit / PAGE_BYTES)
    const sha256At = count * SHA1_BYTES
    const statesAt = sha256At + count * SHA256_BYTES
    const bytes = readWhole(output, statesAt + 2 * STATE_BYTES)
    const cut = (from: number, size: number): Bytes[] =>
      Array.from({ length: count }, (_, index) => bytes.subarray(from + index * size, from + (index + 1) * size))
    return {
      slots: { sha1: cut(0, SHA1_BYTES), sha256: cut(sha256At, SHA256_BYTES) },
      prefix: {
        hashed: plan.zeroFrom,
        sha1: bytes.subarray(statesAt, statesAt + STATE_BYTES),
        sha256: bytes.subarray(statesAt + STATE_BYTES),
      },
    }
  } finally {
    if (files.existsSync(output)) files.removeSync(output)
  }
}

export async function finishDigest(path: string, prefix: UnfinishedDigest): Promise<FileDigests> {
  const output = await hashWithPython(path, finishDigestScript(path, prefix))
  const digests = parseStreamingDigest(output)
  if (digests === null) throw new Error(`file: hashing ${path} failed: ${output.trim().slice(-400)}`)
  return digests
}
