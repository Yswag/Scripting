import type { PackageRecord } from "../pyhost"
import type { StreamPackage } from "../rsd"
import { toBase64, utf8, writeBinaryPlist, ZIP_STORED } from "../util"
import type { ContentFile, InstallContents } from "./contents"

const FILE_MODE = 0o100755
const FOLDER_MODE = 0o40755
const METADATA_MODE = 0o100644
const DEFAULT_FILE_PERMISSIONS = 0o100644 - 0x10000
const HEADER_BYTES = 30
const MODE_EXTRA_BYTES = 6
const END_BYTES = 4
const FRAME_BYTES = 65536 - 4
const FRAME_PREFIX_BYTES = 4
const ZIP32_LIMIT = 0xffffffff

interface Stamp {
  date: number
  time: number
}

function stampOf(milliseconds: number): Stamp {
  const at = new Date(milliseconds)
  if (!(at.getFullYear() >= 1980 && at.getFullYear() <= 2107)) return { date: 33, time: 0 }
  return {
    date: (at.getFullYear() - 1980) << 9 | (at.getMonth() + 1) << 5 | at.getDate(),
    time: at.getHours() << 11 | at.getMinutes() << 5 | at.getSeconds() >> 1,
  }
}

function recordOf(name: string, file: ContentFile, now: Stamp): PackageRecord {
  if (file.source.kind === "file") {
    return { name, mode: FILE_MODE, ...now, method: ZIP_STORED, size: file.size, packed: file.size, path: file.source.local, offset: 0 }
  }
  const { archive, entry } = file.source
  return {
    name, mode: FILE_MODE, ...stampOf(entry.modified), method: entry.method,
    size: entry.size, packed: entry.compressedSize, crc: entry.crc, path: archive, offset: entry.dataOffset,
  }
}

function inline(name: string, mode: number, data: Uint8Array, now: Stamp): PackageRecord {
  return { name, mode, ...now, method: ZIP_STORED, size: data.length, packed: data.length, data: toBase64(data) }
}

export function streamPackage(bundleName: string, parts: InstallContents[]): StreamPackage | null {
  const wrapper = `${bundleName.replace(/\.app$/, "")}.ipa`
  const payload = `${wrapper}/Payload/`
  const root = `${payload}${bundleName}/`
  const now = stampOf(Date.now())
  const nothing = new Uint8Array(0)
  const files = parts.flatMap(part => part.files)
  const folders = [...new Set(parts.flatMap(part => part.directories))].sort()
  const expandedBytes = files.reduce((sum, file) => sum + file.size, 0)
  if (expandedBytes > ZIP32_LIMIT) return null

  const contents: PackageRecord[] = [
    ...[`${wrapper}/`, payload, root, ...folders.map(folder => `${root}${folder}/`)].map(name => inline(name, FOLDER_MODE, nothing, now)),
    ...files.map(file => recordOf(`${root}${file.path}`, file, now)),
  ]
  const metadata = writeBinaryPlist({
    Version: 2,
    StandardDirectoryPerms: FOLDER_MODE,
    StandardFilePerms: DEFAULT_FILE_PERMISSIONS,
    TotalUncompressedBytes: expandedBytes,
    RecordCount: contents.length + 2,
  })
  const records = [
    inline("META-INF/", FOLDER_MODE, nothing, now),
    inline("META-INF/com.apple.ZipMetadata.plist", METADATA_MODE, metadata, now),
    ...contents,
  ]
  const bytes = records.reduce((sum, record) => sum + HEADER_BYTES + utf8(record.name).length + MODE_EXTRA_BYTES + record.packed, END_BYTES)
  if (bytes > ZIP32_LIMIT) return null
  return { wrapper, records, expandedBytes, wireBytes: bytes + FRAME_PREFIX_BYTES * Math.ceil(bytes / FRAME_BYTES) }
}
