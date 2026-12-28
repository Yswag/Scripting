import { swapFile } from "./mp4/files"

type Bytes = Uint8Array

export interface FlacComment {
  key: string
  value: string
}

export interface FlacCover {
  mime: string
  data: Bytes
}

export interface FlacMetadata {
  tags: Record<string, string>
  cover: FlacCover | null
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function readU32be(bytes: Bytes, offset: number): number {
  return (((bytes[offset] << 24) >>> 0) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

function readU32le(bytes: Bytes, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | ((bytes[offset + 3] << 24) >>> 0)) >>> 0
}

export function decodeFlacPicture(block: Bytes): FlacCover | null {
  if (block.length < 32) return null
  const mimeLength: number = readU32be(block, 4)
  let offset: number = 8
  if (offset + mimeLength + 4 > block.length) return null
  const mime: string = decoder.decode(block.subarray(offset, offset + mimeLength))
  offset += mimeLength
  const descriptionLength: number = readU32be(block, offset)
  offset += 4 + descriptionLength + 16
  if (offset + 4 > block.length) return null
  const dataLength: number = readU32be(block, offset)
  offset += 4
  if (dataLength === 0 || offset + dataLength > block.length) return null
  return {
    mime: mime !== "" ? mime : "image/jpeg",
    data: new Uint8Array(block.subarray(offset, offset + dataLength)),
  }
}

function decodeVorbisComments(block: Bytes): Record<string, string> {
  const tags: Record<string, string> = {}
  if (block.length < 8) return tags
  const vendorLength: number = readU32le(block, 0)
  let offset: number = 4 + vendorLength
  if (offset + 4 > block.length) return tags
  const count: number = readU32le(block, offset)
  offset += 4
  for (let index = 0; index < count; index += 1) {
    if (offset + 4 > block.length) break
    const length: number = readU32le(block, offset)
    offset += 4
    if (offset + length > block.length) break
    const text: string = decoder.decode(block.subarray(offset, offset + length))
    offset += length
    const equals: number = text.indexOf("=")
    if (equals <= 0) continue
    const key: string = text.slice(0, equals).toUpperCase()
    if (tags[key] === undefined) tags[key] = text.slice(equals + 1)
  }
  return tags
}

function u32be(value: number): Bytes {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff])
}

function u32le(value: number): Bytes {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff])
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

export function flacPicture(cover: FlacCover): Bytes {
  const mime = encoder.encode(cover.mime)
  return concat([
    u32be(3),
    u32be(mime.length),
    mime,
    u32be(0),
    new Uint8Array(16),
    u32be(cover.data.length),
    cover.data,
  ])
}

export function encodeVorbisCommentPacket(vendor: string, comments: FlacComment[]): Bytes {
  const vendorBytes = encoder.encode(vendor)
  const chunks: Bytes[] = [u32le(vendorBytes.length), vendorBytes, u32le(comments.length)]
  for (const comment of comments) {
    const text = encoder.encode(comment.key + "=" + comment.value)
    chunks.push(u32le(text.length))
    chunks.push(text)
  }
  return concat(chunks)
}

export function applyFlacMetadata(data: Bytes, comments: FlacComment[], cover: FlacCover | null): Bytes {
  if (data.length < 8 || data[0] !== 0x66 || data[1] !== 0x4c || data[2] !== 0x61 || data[3] !== 0x43) {
    throw new Error("flac: missing fLaC magic")
  }
  const kept: Array<{ type: number; body: Bytes }> = []
  let offset = 4
  let last = false
  while (!last) {
    if (offset + 4 > data.length) throw new Error("flac: truncated metadata block header")
    const first = data[offset]
    last = (first & 0x80) !== 0
    const type = first & 0x7f
    const length = (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]
    offset += 4
    if (offset + length > data.length) throw new Error("flac: truncated metadata block")
    const body = data.subarray(offset, offset + length)
    offset += length
    if (type !== 4 && type !== 6) kept.push({ type, body })
  }
  const blocks: Array<{ type: number; body: Bytes }> = kept.slice()
  blocks.push({ type: 4, body: encodeVorbisCommentPacket("SpotiRip", comments) })
  if (cover !== null) blocks.push({ type: 6, body: flacPicture(cover) })
  const chunks: Bytes[] = [new Uint8Array([0x66, 0x4c, 0x61, 0x43])]
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (block.body.length > 0xffffff) throw new Error("flac: metadata block is too large")
    const header = new Uint8Array(4)
    header[0] = (index === blocks.length - 1 ? 0x80 : 0) | block.type
    header[1] = (block.body.length >>> 16) & 0xff
    header[2] = (block.body.length >>> 8) & 0xff
    header[3] = block.body.length & 0xff
    chunks.push(header, block.body)
  }
  chunks.push(data.subarray(offset))
  return concat(chunks)
}

function toData(bytes: Bytes): Data {
  const data: Data | null = Data.fromUint8Array(bytes)
  if (data === null) throw new Error("flac: data conversion failed")
  return data
}

const FLAC_COPY_CHUNK: number = 1024 * 1024

export function applyFlacMetadataFile(inputPath: string, outputPath: string, comments: FlacComment[], cover: FlacCover | null): void {
  const size: number = FileManager.statSync(inputPath).size
  const source: FileEntity = FileEntity.openForReading(inputPath)
  const temporary: string = outputPath + ".tmp"
  let target: FileEntity | null = null
  try {
    if (size < 8) throw new Error("flac: missing fLaC magic")
    const magic = source.read(4).toUint8Array()
    if (magic === null || magic.length < 4 || magic[0] !== 0x66 || magic[1] !== 0x4c || magic[2] !== 0x61 || magic[3] !== 0x43) {
      throw new Error("flac: missing fLaC magic")
    }
    const kept: Array<{ type: number; body: Bytes }> = []
    let offset: number = 4
    let last = false
    while (!last) {
      if (offset + 4 > size) throw new Error("flac: truncated metadata block header")
      if (!source.seek(offset)) throw new Error("flac: seek failed")
      const headerBytes = source.read(4).toUint8Array()
      if (headerBytes === null || headerBytes.length < 4) throw new Error("flac: truncated metadata block header")
      last = (headerBytes[0] & 0x80) !== 0
      const type = headerBytes[0] & 0x7f
      const length = (headerBytes[1] << 16) | (headerBytes[2] << 8) | headerBytes[3]
      offset += 4
      if (offset + length > size) throw new Error("flac: truncated metadata block")
      if (type !== 4 && type !== 6) {
        if (!source.seek(offset)) throw new Error("flac: seek failed")
        const body = source.read(length).toUint8Array()
        if (body === null || body.length !== length) throw new Error("flac: truncated metadata block")
        kept.push({ type, body: new Uint8Array(body) })
      }
      offset += length
    }
    const blocks: Array<{ type: number; body: Bytes }> = kept.slice()
    blocks.push({ type: 4, body: encodeVorbisCommentPacket("SpotiRip", comments) })
    if (cover !== null) blocks.push({ type: 6, body: flacPicture(cover) })
    if (FileManager.existsSync(temporary)) FileManager.removeSync(temporary)
    target = FileEntity.openNewForWriting(temporary)
    target.write(toData(new Uint8Array([0x66, 0x4c, 0x61, 0x43])))
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index]
      if (block.body.length > 0xffffff) throw new Error("flac: metadata block is too large")
      const header = new Uint8Array(4)
      header[0] = (index === blocks.length - 1 ? 0x80 : 0) | block.type
      header[1] = (block.body.length >>> 16) & 0xff
      header[2] = (block.body.length >>> 8) & 0xff
      header[3] = block.body.length & 0xff
      target.write(toData(header))
      target.write(toData(block.body))
    }
    if (!source.seek(offset)) throw new Error("flac: seek failed")
    let remaining: number = size - offset
    while (remaining > 0) {
      const chunk = source.read(Math.min(FLAC_COPY_CHUNK, remaining))
      if (chunk.size === 0) throw new Error("flac: source ended early")
      target.write(chunk)
      remaining -= chunk.size
    }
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

export function readFlacMetadata(path: string, options: { cover?: boolean } = {}): FlacMetadata {
  const tags: Record<string, string> = {}
  let cover: FlacCover | null = null
  let source: FileEntity | null = null
  try {
    const size: number = FileManager.statSync(path).size
    if (size < 8) return { tags, cover }
    source = FileEntity.openForReading(path)
    const magic = source.read(4).toUint8Array()
    if (magic === null || magic.length < 4 || magic[0] !== 0x66 || magic[1] !== 0x4c || magic[2] !== 0x61 || magic[3] !== 0x43) {
      return { tags, cover }
    }
    let offset: number = 4
    let last: boolean = false
    while (!last && offset + 4 <= size) {
      if (!source.seek(offset)) break
      const header = source.read(4).toUint8Array()
      if (header === null || header.length < 4) break
      last = (header[0] & 0x80) !== 0
      const type: number = header[0] & 0x7f
      const length: number = (header[1] << 16) | (header[2] << 8) | header[3]
      offset += 4
      if (offset + length > size) break
      if (type === 4) {
        if (source.seek(offset)) {
          const body = source.read(length).toUint8Array()
          if (body !== null && body.length === length) Object.assign(tags, decodeVorbisComments(body))
        }
      } else if (type === 6 && options.cover === true && cover === null && length <= 8 * 1024 * 1024) {
        if (source.seek(offset)) {
          const body = source.read(length).toUint8Array()
          if (body !== null && body.length === length) cover = decodeFlacPicture(body)
        }
      }
      offset += length
    }
  } catch {
  } finally {
    if (source !== null) {
      try { source.close() } catch {}
    }
  }
  return { tags, cover }
}
