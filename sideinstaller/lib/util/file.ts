import type { Bytes } from "./bytes"
import { fromHex } from "./bytes"
import { crc32 } from "./crc32"
import { sha1, sha256 } from "./hash"
import { pythonHeld, pythonHosted, runPython } from "./python"

export const FILE_CHUNK_BYTES = 16 * 1024 * 1024
export const WHOLE_READ_LIMIT = 1024 * 1024 * 1024 - 1

export interface FileDigests {
  sha1: Bytes
  sha256: Bytes
}

function runtime(name: string): any {
  const value: any = (globalThis as any)[name]
  if (value === undefined) throw new Error(`file: this build has no ${name}`)
  return value
}

function dataBytes(data: any): Bytes {
  const raw: any = data.toUint8Array()
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer)
}

export function fileSize(path: string): number {
  return Number(runtime("FileManager").statSync(path).size ?? 0)
}

export function* readFileChunks(path: string, chunkBytes: number = FILE_CHUNK_BYTES): Generator<Bytes> {
  const entity: any = runtime("FileEntity").openForReading(path)
  try {
    for (;;) {
      const data: any = entity.read(chunkBytes)
      if (data == null || data.length === 0) return
      yield dataBytes(data)
    }
  } finally {
    entity.close()
  }
}

export class RandomAccessFile {
  private readonly entity: any

  constructor(readonly path: string) {
    this.entity = runtime("FileEntity").openForReading(path)
  }

  read(offset: number, length: number): Bytes {
    if (!this.entity.seek(offset)) throw new Error(`file: cannot seek ${this.path} to ${offset}`)
    const out = new Uint8Array(length)
    let filled = 0
    while (filled < length) {
      const data: any = this.entity.read(length - filled)
      if (data == null || data.length === 0) throw new Error(`file: ${this.path} ended ${length - filled} bytes before ${offset + length}`)
      out.set(dataBytes(data), filled)
      filled += data.length
    }
    return out
  }

  close(): void {
    this.entity.close()
  }
}

export interface FileRange {
  path: string
  offset: number
  length: number
  inflate?: { size: number, crc: number }
}

function deliveredLength(range: FileRange): number {
  return range.inflate?.size ?? range.length
}

export function rangesLength(ranges: FileRange[]): number {
  return ranges.reduce((sum, range) => sum + deliveredLength(range), 0)
}

function rangesInflate(ranges: FileRange[]): boolean {
  return ranges.some(range => range.inflate !== undefined)
}

function* rangeData(ranges: FileRange[], chunkBytes: number): Generator<any> {
  if (rangesInflate(ranges)) throw new Error("file: ranges that inflate can only be sent through a lent connection")
  for (const range of ranges) {
    if (range.length === 0) continue
    const entity: any = runtime("FileEntity").openForReading(range.path)
    try {
      if (!entity.seek(range.offset)) throw new Error(`file: cannot seek ${range.path} to ${range.offset}`)
      let left = range.length
      while (left > 0) {
        const data: any = entity.read(Math.min(chunkBytes, left))
        if (data == null || data.length === 0) throw new Error(`file: ${range.path} ended ${left} bytes before ${range.offset + range.length}`)
        left -= data.length
        yield data
      }
    } finally {
      entity.close()
    }
  }
}

export function* readFileRanges(ranges: FileRange[], chunkBytes: number = FILE_CHUNK_BYTES): Generator<Bytes> {
  for (const data of rangeData(ranges, chunkBytes)) yield dataBytes(data)
}

export function writeFileRanges(ranges: FileRange[], output: string): number {
  const entity: any = runtime("FileEntity").openNewForWriting(output)
  let written = 0
  try {
    for (const data of rangeData(ranges, FILE_CHUNK_BYTES)) {
      entity.write(data)
      written += data.length
    }
  } finally {
    entity.close()
  }
  return written
}

export function digestBytes(bytes: Bytes): FileDigests {
  return { sha1: sha1(bytes), sha256: sha256(bytes) }
}

export async function digestFile(path: string, knownSize?: number): Promise<FileDigests> {
  const size = knownSize ?? fileSize(path)
  if (size > WHOLE_READ_LIMIT) {
    if (pythonHeld() && !pythonHosted()) throw new Error(`file: ${path} is ${size} bytes, over ${WHOLE_READ_LIMIT}, and Python is held by the device link`)
    return digestFileStreaming(path)
  }
  const data: any = runtime("FileManager").readAsDataSync(path)
  const crypto: any = runtime("Crypto")
  return { sha1: dataBytes(crypto.sha1(data)), sha256: dataBytes(crypto.sha256(data)) }
}

export function streamingDigestScript(path: string): string {
  return [
    "import hashlib",
    "a = hashlib.sha1()",
    "b = hashlib.sha256()",
    `with open(${JSON.stringify(path)}, "rb") as f:`,
    `    for chunk in iter(lambda: f.read(${FILE_CHUNK_BYTES}), b""):`,
    "        a.update(chunk)",
    "        b.update(chunk)",
    "print(a.hexdigest(), b.hexdigest())",
  ].join("\n")
}

export function parseStreamingDigest(output: string): FileDigests | null {
  const match = /([0-9a-f]{40}) ([0-9a-f]{64})/.exec(output)
  if (match === null) return null
  return { sha1: fromHex(match[1]), sha256: fromHex(match[2]) }
}

export function crc32Script(paths: string[]): string {
  return [
    "import zlib, json",
    "out = []",
    `for path in json.loads(${JSON.stringify(JSON.stringify(paths))}):`,
    "    crc = 0",
    "    with open(path, 'rb') as f:",
    `        for chunk in iter(lambda: f.read(${FILE_CHUNK_BYTES}), b''):`,
    "            crc = zlib.crc32(chunk, crc)",
    "    out.append(crc)",
    "print('CRC32 ' + json.dumps(out))",
  ].join("\n")
}

export function parseCrc32Output(output: string, count: number): number[] | null {
  const match = /CRC32 (\[[0-9, ]*\])/.exec(output)
  if (match === null) return null
  const values = JSON.parse(match[1]) as number[]
  return values.length === count ? values.map(value => value >>> 0) : null
}

export async function crc32Files(paths: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>()
  if (paths.length === 0) return result
  const python = pythonHosted() || (!pythonHeld() && typeof (globalThis as any).Python?.run === "function")
  if (python) {
    const run = await runPython(crc32Script(paths))
    const values = run.exitCode === 0 ? parseCrc32Output(run.output, paths.length) : null
    if (values === null) throw new Error(`file: crc32 failed (exit ${run.exitCode}): ${run.output.trim().slice(-400)}`)
    paths.forEach((path, i) => result.set(path, values[i]))
    return result
  }
  for (const path of paths) {
    let crc = 0
    for (const chunk of readFileChunks(path)) crc = crc32(chunk, crc)
    result.set(path, crc)
  }
  return result
}

async function digestFileStreaming(path: string): Promise<FileDigests> {
  const result = await runPython(streamingDigestScript(path))
  const digests = result.exitCode === 0 ? parseStreamingDigest(result.output) : null
  if (digests === null) {
    const reason = result.cancelled === true ? "cancelled" : result.timedOut === true ? "timed out" : `exit ${result.exitCode}`
    throw new Error(`file: hashing ${path} failed (${reason}): ${result.output.trim().slice(-400)}`)
  }
  return digests
}
