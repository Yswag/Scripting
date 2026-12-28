import type { Bytes } from "../spotify"
import { canonicalTrackLink } from "../spotify"
import { decodeFlacPicture, flacPicture } from "./flac"
import type { FlacComment, FlacCover, FlacMetadata } from "./flac"
import { swapFile } from "./mp4/files"

export interface OggPage {
  flags: number
  granule: bigint
  serial: number
  sequence: number
  segments: Bytes
  payload: Bytes
}

export interface OggPacketLocation {
  startPage: number
  startSegment: number
  endPage: number
  endSegment: number
}

export interface OggVorbisComment {
  location: OggPacketLocation
  packet: Bytes
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function readU32le(data: Bytes, offset: number): number {
  return (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0
}

function writeU32le(target: Bytes, offset: number, value: number): void {
  target[offset] = value & 0xff
  target[offset + 1] = (value >>> 8) & 0xff
  target[offset + 2] = (value >>> 16) & 0xff
  target[offset + 3] = (value >>> 24) & 0xff
}

function u32le(value: number): Bytes {
  const out = new Uint8Array(4)
  writeU32le(out, 0, value)
  return out
}

function readU64le(data: Bytes, offset: number): bigint {
  let value: bigint = 0n
  for (let index = 7; index >= 0; index -= 1) value = (value << 8n) | BigInt(data[offset + index])
  return value
}

function writeU64le(target: Bytes, offset: number, value: bigint): void {
  for (let index = 0; index < 8; index += 1) target[offset + index] = Number((value >> BigInt(index * 8)) & 0xffn)
}

function concat(chunks: Bytes[]): Bytes {
  let length = 0
  for (const chunk of chunks) length += chunk.length
  const out = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function copyBytes(data: Bytes, start: number, end: number): Bytes {
  return new Uint8Array(data.subarray(start, end))
}

function startsWithOggS(data: Bytes, offset: number): boolean {
  return offset + 4 <= data.length && data[offset] === 0x4f && data[offset + 1] === 0x67 && data[offset + 2] === 0x67 && data[offset + 3] === 0x53
}

function isVorbisPacket(packet: Bytes, type: number): boolean {
  return packet.length >= 8 && packet[0] === type &&
    packet[1] === 0x76 && packet[2] === 0x6f && packet[3] === 0x72 && packet[4] === 0x62 && packet[5] === 0x69 && packet[6] === 0x73
}

function hasVorbisHeader(data: Bytes, offset: number): boolean {
  if (offset + 7 > data.length || data[offset] !== 1) return false
  return data[offset + 1] === 0x76 && data[offset + 2] === 0x6f && data[offset + 3] === 0x72 && data[offset + 4] === 0x62 && data[offset + 5] === 0x69 && data[offset + 6] === 0x73
}

function base64(bytes: Bytes): string {
  const data: Data | null = Data.fromUint8Array(bytes)
  if (data === null) throw new Error("ogg: base64 conversion failed")
  return data.toBase64String()
}

export function parseOggPages(data: Bytes): OggPage[] {
  const pages: OggPage[] = []
  let offset = 0
  while (offset < data.length) {
    if (!startsWithOggS(data, offset)) break
    if (offset + 27 > data.length) throw new Error("truncated OGG page at " + offset)
    const segmentCount: number = data[offset + 26]
    const headerSize: number = 27 + segmentCount
    if (offset + headerSize > data.length) throw new Error("truncated OGG page at " + offset)
    const segments: Bytes = copyBytes(data, offset + 27, offset + headerSize)
    let payloadSize = 0
    for (let index = 0; index < segments.length; index += 1) payloadSize += segments[index]
    const payloadStart: number = offset + headerSize
    if (payloadStart + payloadSize > data.length) throw new Error("truncated OGG data at " + offset)
    pages.push({
      flags: data[offset + 5],
      granule: readU64le(data, offset + 6),
      serial: readU32le(data, offset + 14),
      sequence: readU32le(data, offset + 18),
      segments,
      payload: copyBytes(data, payloadStart, payloadStart + payloadSize),
    })
    offset = payloadStart + payloadSize
  }
  if (pages.length === 0) throw new Error("no OGG page found")
  return pages
}

export function oggStreamComplete(pages: OggPage[]): boolean {
  return pages.length > 0 && (pages[pages.length - 1].flags & 0x04) !== 0
}

export function segmentOffset(page: OggPage, segment: number): number {
  let offset = 0
  for (let index = 0; index < segment; index += 1) offset += page.segments[index]
  return offset
}

export function findVorbisComment(pages: OggPage[]): OggVorbisComment {
  const location: OggPacketLocation = { startPage: -1, startSegment: 0, endPage: -1, endSegment: 0 }
  let chunks: Bytes[] = []
  let length = 0
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    const page: OggPage = pages[pageIndex]
    for (let segmentIndex = 0; segmentIndex < page.segments.length; segmentIndex += 1) {
      if (length === 0) {
        location.startPage = pageIndex
        location.startSegment = segmentIndex
      }
      const size: number = page.segments[segmentIndex]
      const offset: number = segmentOffset(page, segmentIndex)
      chunks.push(page.payload.subarray(offset, offset + size))
      length += size
      if (size === 255) continue
      const packet: Bytes = concat(chunks)
      if (isVorbisPacket(packet, 3)) {
        location.endPage = pageIndex
        location.endSegment = segmentIndex
        return { location, packet }
      }
      chunks = []
      length = 0
    }
  }
  throw new Error("Vorbis comment packet not found")
}

export function buildVorbisComment(original: Bytes, comments: FlacComment[], cover: FlacCover | null): Bytes {
  if (original.length < 8) throw new Error("invalid Vorbis comment packet")
  const vendorLength: number = readU32le(original, 7)
  const vendorStart: number = 11
  const commentCountOffset: number = vendorStart + vendorLength
  if (commentCountOffset + 4 > original.length) throw new Error("truncated Vorbis vendor")
  const commentCount: number = readU32le(original, commentCountOffset)
  let cursor: number = commentCountOffset + 4
  const existing: string[] = []
  for (let index = 0; index < commentCount; index += 1) {
    if (cursor + 4 > original.length) throw new Error("truncated Vorbis comment")
    const length: number = readU32le(original, cursor)
    cursor += 4
    if (cursor + length > original.length) throw new Error("invalid Vorbis comment length")
    existing.push(decoder.decode(original.subarray(cursor, cursor + length)))
    cursor += length
  }
  const updates: Map<string, string> = new Map()
  for (const comment of comments) updates.set(comment.key.toUpperCase(), comment.value)
  if (cover !== null) updates.set("METADATA_BLOCK_PICTURE", base64(flacPicture(cover)))
  const filtered: string[] = []
  for (const comment of existing) {
    const separator: number = comment.indexOf("=")
    if (separator < 0) {
      filtered.push(comment)
      continue
    }
    const key: string = comment.slice(0, separator).toUpperCase()
    const value: string = comment.slice(separator + 1)
    if (updates.has(key) || key === "ALBUM_ARTIST") continue
    if ((key === "COMMENT" || key === "DESCRIPTION") && canonicalTrackLink(value) !== "") continue
    filtered.push(comment)
  }
  const keys: string[] = Array.from(updates.keys()).sort()
  for (const key of keys) filtered.push(key + "=" + (updates.get(key) ?? ""))
  const chunks: Bytes[] = [
    original.subarray(0, 7),
    u32le(vendorLength),
    original.subarray(vendorStart, commentCountOffset),
    u32le(filtered.length),
  ]
  for (const comment of filtered) {
    const text: Bytes = encoder.encode(comment)
    chunks.push(u32le(text.length), text)
  }
  chunks.push(new Uint8Array([1]))
  return concat(chunks)
}

export function packetPages(serial: number, packet: Bytes): OggPage[] {
  const segments: number[] = []
  let remaining: number = packet.length
  while (remaining >= 255) {
    segments.push(255)
    remaining -= 255
  }
  segments.push(remaining)
  const pages: OggPage[] = []
  let segmentOffsetValue = 0
  let payloadOffset = 0
  while (segmentOffsetValue < segments.length) {
    const count: number = Math.min(segments.length - segmentOffsetValue, 255)
    const pageSegments: number[] = segments.slice(segmentOffsetValue, segmentOffsetValue + count)
    let payloadSize = 0
    for (const size of pageSegments) payloadSize += size
    pages.push({
      flags: pages.length > 0 ? 1 : 0,
      granule: 0n,
      serial,
      sequence: 0,
      segments: new Uint8Array(pageSegments),
      payload: copyBytes(packet, payloadOffset, payloadOffset + payloadSize),
    })
    segmentOffsetValue += count
    payloadOffset += payloadSize
  }
  return pages
}

const OGG_CRC_TABLE: Uint32Array = ((): Uint32Array => {
  const table: Uint32Array = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value: number = (index << 24) >>> 0
    for (let bit = 0; bit < 8; bit += 1) {
      if ((value & 0x80000000) !== 0) value = ((value << 1) ^ 0x04c11db7) >>> 0
      else value = (value << 1) >>> 0
    }
    table[index] = value >>> 0
  }
  return table
})()

export function encodeOggPage(page: OggPage): Bytes {
  const output = new Uint8Array(27 + page.segments.length + page.payload.length)
  output[0] = 0x4f
  output[1] = 0x67
  output[2] = 0x67
  output[3] = 0x53
  output[5] = page.flags
  writeU64le(output, 6, page.granule)
  writeU32le(output, 14, page.serial)
  writeU32le(output, 18, page.sequence)
  output[26] = page.segments.length
  output.set(page.segments, 27)
  output.set(page.payload, 27 + page.segments.length)
  let crc = 0
  for (let index = 0; index < output.length; index += 1) {
    crc = (((crc << 8) >>> 0) ^ OGG_CRC_TABLE[((crc >>> 24) ^ output[index]) & 0xff]) >>> 0
  }
  writeU32le(output, 22, crc)
  return output
}

export function normalizeOgg(data: Bytes): Bytes {
  let offset = 0
  while (offset + 27 <= data.length) {
    if (!startsWithOggS(data, offset)) throw new Error("invalid OGG page at byte " + offset)
    const segments: number = data[offset + 26]
    const headerSize: number = 27 + segments
    if (offset + headerSize > data.length) throw new Error("truncated OGG page")
    const payload: number = offset + headerSize
    if (hasVorbisHeader(data, payload)) {
      if (offset === 0) return data
      return data.subarray(offset)
    }
    let pageSize: number = headerSize
    for (let index = offset + 27; index < offset + headerSize; index += 1) pageSize += data[index]
    if (pageSize <= 0 || offset + pageSize > data.length) throw new Error("invalid OGG page size")
    offset += pageSize
  }
  throw new Error("no Vorbis header found in OGG file")
}

export function applyOggMetadata(data: Bytes, comments: FlacComment[], cover: FlacCover | null): Bytes {
  const pages: OggPage[] = parseOggPages(data)
  const found: OggVorbisComment = findVorbisComment(pages)
  const location: OggPacketLocation = found.location
  const updated: Bytes = buildVorbisComment(found.packet, comments, cover)
  const rebuilt: OggPage[] = pages.slice(0, location.startPage)
  const startPage: OggPage = pages[location.startPage]
  if (location.startSegment > 0) {
    const end: number = segmentOffset(startPage, location.startSegment)
    rebuilt.push({
      flags: startPage.flags,
      granule: startPage.granule,
      serial: startPage.serial,
      sequence: 0,
      segments: copyBytes(startPage.segments, 0, location.startSegment),
      payload: copyBytes(startPage.payload, 0, end),
    })
  }
  rebuilt.push(...packetPages(startPage.serial, updated))
  const endPage: OggPage = pages[location.endPage]
  if (location.endSegment + 1 < endPage.segments.length) {
    const start: number = segmentOffset(endPage, location.endSegment + 1)
    rebuilt.push({
      flags: 0,
      granule: endPage.granule,
      serial: endPage.serial,
      sequence: 0,
      segments: copyBytes(endPage.segments, location.endSegment + 1, endPage.segments.length),
      payload: copyBytes(endPage.payload, start, endPage.payload.length),
    })
  }
  rebuilt.push(...pages.slice(location.endPage + 1))
  const output: Bytes = concat(rebuilt.map((page: OggPage, index: number): Bytes => encodeOggPage({ ...page, sequence: index })))
  if (!oggStreamComplete(pages)) console.warn("Warning: the OGG stream has no end-of-stream page; the file may be incomplete")
  return output
}

function vorbisTagValue(packet: Bytes, key: string): string {
  if (packet.length < 11) return ""
  const vendorLength: number = readU32le(packet, 7)
  let offset: number = 11 + vendorLength
  if (offset + 4 > packet.length) return ""
  const count: number = readU32le(packet, offset)
  offset += 4
  for (let index = 0; index < count; index += 1) {
    if (offset + 4 > packet.length) return ""
    const length: number = readU32le(packet, offset)
    offset += 4
    if (offset + length > packet.length) return ""
    const text: string = decoder.decode(packet.subarray(offset, offset + length))
    offset += length
    const equals: number = text.indexOf("=")
    if (equals <= 0) continue
    if (text.slice(0, equals).toUpperCase() === key) return text.slice(equals + 1)
  }
  return ""
}

function vorbisTagsMap(packet: Bytes, includeCover: boolean): FlacMetadata {
  const tags: Record<string, string> = {}
  let cover: FlacCover | null = null
  if (packet.length < 11) return { tags, cover }
  const vendorLength: number = readU32le(packet, 7)
  let offset: number = 11 + vendorLength
  if (offset + 4 > packet.length) return { tags, cover }
  const count: number = readU32le(packet, offset)
  offset += 4
  for (let index = 0; index < count; index += 1) {
    if (offset + 4 > packet.length) break
    const length: number = readU32le(packet, offset)
    offset += 4
    if (offset + length > packet.length) break
    const text: string = decoder.decode(packet.subarray(offset, offset + length))
    offset += length
    const equals: number = text.indexOf("=")
    if (equals <= 0) continue
    const key: string = text.slice(0, equals).toUpperCase()
    const value: string = text.slice(equals + 1)
    if (key === "METADATA_BLOCK_PICTURE") {
      if (includeCover && cover === null) {
        try {
          const decoded = Buffer.from(value, "base64")
          cover = decodeFlacPicture(new Uint8Array(decoded.buffer, decoded.byteOffset, decoded.byteLength))
        } catch {}
      }
      continue
    }
    if (tags[key] === undefined) tags[key] = value
  }
  return { tags, cover }
}

export function readOggMetadata(path: string, options: { cover?: boolean } = {}): FlacMetadata {
  const size: number = FileManager.statSync(path).size
  const source: FileEntity = FileEntity.openForReading(path)
  try {
    let offset: number = 0
    let carry: Bytes[] = []
    while (offset < size) {
      const read: FileOggPage | null = readOggPageAt(source, offset, size)
      if (read === null) return { tags: {}, cover: null }
      offset = read.next
      const page: OggPage = read.page
      for (let segmentIndex = 0; segmentIndex < page.segments.length; segmentIndex += 1) {
        const segmentSize: number = page.segments[segmentIndex]
        const segmentStart: number = segmentOffset(page, segmentIndex)
        carry.push(page.payload.subarray(segmentStart, segmentStart + segmentSize))
        if (segmentSize === 255) continue
        const packet: Bytes = concat(carry)
        carry = []
        if (isVorbisPacket(packet, 3)) return vorbisTagsMap(packet, options.cover === true)
      }
    }
    return { tags: {}, cover: null }
  } catch {
    return { tags: {}, cover: null }
  } finally {
    try { source.close() } catch {}
  }
}

export function readOggVorbisTag(path: string, key: string): string {
  const target: string = key.toUpperCase()
  const size: number = FileManager.statSync(path).size
  const source: FileEntity = FileEntity.openForReading(path)
  try {
    let offset: number = 0
    let carry: Bytes[] = []
    while (offset < size) {
      const read: FileOggPage | null = readOggPageAt(source, offset, size)
      if (read === null) return ""
      offset = read.next
      const page: OggPage = read.page
      for (let segmentIndex = 0; segmentIndex < page.segments.length; segmentIndex += 1) {
        const segmentSize: number = page.segments[segmentIndex]
        const segmentStart: number = segmentOffset(page, segmentIndex)
        carry.push(page.payload.subarray(segmentStart, segmentStart + segmentSize))
        if (segmentSize === 255) continue
        const packet: Bytes = concat(carry)
        carry = []
        if (isVorbisPacket(packet, 3)) return vorbisTagValue(packet, target)
      }
    }
    return ""
  } catch {
    return ""
  } finally {
    try { source.close() } catch {}
  }
}

interface FileOggPage {
  page: OggPage
  next: number
}

function readOggPageAt(source: FileEntity, offset: number, size: number): FileOggPage | null {
  if (offset >= size) return null
  if (offset + 27 > size) throw new Error("truncated OGG page at " + offset)
  if (!source.seek(offset)) throw new Error("ogg: seek failed")
  const headerData = source.read(27).toUint8Array()
  if (headerData === null || headerData.length !== 27) throw new Error("truncated OGG page at " + offset)
  if (headerData[0] !== 0x4f || headerData[1] !== 0x67 || headerData[2] !== 0x67 || headerData[3] !== 0x53) {
    throw new Error("invalid OGG page at byte " + offset)
  }
  const segmentCount: number = headerData[26]
  const headerSize: number = 27 + segmentCount
  if (offset + headerSize > size) throw new Error("truncated OGG page at " + offset)
  const segmentData: Bytes = new Uint8Array(segmentCount)
  if (segmentCount > 0) {
    const bytes = source.read(segmentCount).toUint8Array()
    if (bytes === null || bytes.length !== segmentCount) throw new Error("truncated OGG page at " + offset)
    segmentData.set(bytes)
  }
  let payloadSize = 0
  for (let index = 0; index < segmentCount; index += 1) payloadSize += segmentData[index]
  if (offset + headerSize + payloadSize > size) throw new Error("truncated OGG data at " + offset)
  let payload: Bytes = new Uint8Array(0)
  if (payloadSize > 0) {
    const bytes = source.read(payloadSize).toUint8Array()
    if (bytes === null || bytes.length !== payloadSize) throw new Error("truncated OGG data at " + offset)
    payload = new Uint8Array(bytes)
  }
  return {
    page: {
      flags: headerData[5],
      granule: readU64le(headerData, 6),
      serial: readU32le(headerData, 14),
      sequence: readU32le(headerData, 18),
      segments: segmentData,
      payload,
    },
    next: offset + headerSize + payloadSize,
  }
}

function oggData(bytes: Bytes): Data {
  const data: Data | null = Data.fromUint8Array(bytes)
  if (data === null) throw new Error("ogg: data conversion failed")
  return data
}

export function applyOggMetadataFile(inputPath: string, outputPath: string, comments: FlacComment[], cover: FlacCover | null): void {
  const size: number = FileManager.statSync(inputPath).size
  const source: FileEntity = FileEntity.openForReading(inputPath)
  const temporary: string = outputPath + ".tmp"
  let target: FileEntity | null = null
  try {
    let readOffset: number = 0
    const nextPage = (): OggPage | null => {
      const read: FileOggPage | null = readOggPageAt(source, readOffset, size)
      if (read === null) return null
      readOffset = read.next
      return read.page
    }
    let first: OggPage | null = null
    while (true) {
      const candidate: OggPage | null = nextPage()
      if (candidate === null) break
      if (hasVorbisHeader(candidate.payload, 0)) {
        first = candidate
        break
      }
    }
    if (first === null) throw new Error("no Vorbis header found in OGG file")
    const buffered: OggPage[] = []
    let current: OggPage | null = first
    let pageIndex: number = 0
    let packetStartPage: number = 0
    let packetStartSegment: number = 0
    let carry: Bytes[] = []
    let carryLength: number = 0
    const location: OggPacketLocation = { startPage: -1, startSegment: 0, endPage: -1, endSegment: 0 }
    let packetBytes: Bytes | null = null
    while (current !== null) {
      buffered.push(current)
      for (let segmentIndex = 0; segmentIndex < current.segments.length; segmentIndex += 1) {
        if (carryLength === 0) {
          packetStartPage = pageIndex
          packetStartSegment = segmentIndex
        }
        const segmentSize: number = current.segments[segmentIndex]
        const segmentStart: number = segmentOffset(current, segmentIndex)
        carry.push(current.payload.subarray(segmentStart, segmentStart + segmentSize))
        carryLength += segmentSize
        if (segmentSize === 255) continue
        const packet: Bytes = concat(carry)
        carry = []
        carryLength = 0
        if (isVorbisPacket(packet, 3)) {
          location.startPage = packetStartPage
          location.startSegment = packetStartSegment
          location.endPage = pageIndex
          location.endSegment = segmentIndex
          packetBytes = packet
          break
        }
      }
      if (packetBytes !== null) break
      pageIndex += 1
      current = nextPage()
    }
    if (packetBytes === null) throw new Error("Vorbis comment packet not found")
    if (FileManager.existsSync(temporary)) FileManager.removeSync(temporary)
    target = FileEntity.openNewForWriting(temporary)
    let sequence: number = 0
    let lastFlags: number = 0
    const writePage = (page: OggPage): void => {
      if (sequence > 0xffffffff) throw new Error("too many OGG pages")
      target?.write(oggData(encodeOggPage({ ...page, sequence })))
      sequence += 1
      lastFlags = page.flags
    }
    for (let index = 0; index < location.startPage; index += 1) writePage(buffered[index])
    const startPage: OggPage = buffered[location.startPage]
    if (location.startSegment > 0) {
      const end: number = segmentOffset(startPage, location.startSegment)
      writePage({
        flags: startPage.flags,
        granule: startPage.granule,
        serial: startPage.serial,
        sequence: 0,
        segments: copyBytes(startPage.segments, 0, location.startSegment),
        payload: copyBytes(startPage.payload, 0, end),
      })
    }
    const updated: Bytes = buildVorbisComment(packetBytes, comments, cover)
    for (const page of packetPages(startPage.serial, updated)) writePage(page)
    const endPage: OggPage = buffered[location.endPage]
    if (location.endSegment + 1 < endPage.segments.length) {
      const start: number = segmentOffset(endPage, location.endSegment + 1)
      writePage({
        flags: 0,
        granule: endPage.granule,
        serial: endPage.serial,
        sequence: 0,
        segments: copyBytes(endPage.segments, location.endSegment + 1, endPage.segments.length),
        payload: copyBytes(endPage.payload, start, endPage.payload.length),
      })
    }
    while (true) {
      const page: OggPage | null = nextPage()
      if (page === null) break
      writePage(page)
    }
    if ((lastFlags & 0x04) === 0) console.warn("Warning: the OGG stream has no end-of-stream page; the file may be incomplete")
    target.close()
    target = null
    swapFile(temporary, outputPath)
  } catch (error) {
    if (target !== null) {
      try { target.close() } catch {}
    }
    if (FileManager.existsSync(temporary)) FileManager.removeSync(temporary)
    throw error
  } finally {
    try { source.close() } catch {}
  }
}
