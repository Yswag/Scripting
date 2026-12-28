import type { Bytes } from "../spotify"
import { buildMp4Ftyp, buildMp4MdatHeader, buildMp4Moov, MPEG4_AUDIO_OBJECT_TYPE, muxAacFrames, parseAudioSpecificConfig } from "./mp4/mux"
import type { AacStreamConfig, ParsedAacConfig } from "./mp4/mux"
import { swapFile } from "./mp4/files"

export interface SpacPage {
  flags: number
  frames: Bytes[]
  config: boolean
}

export interface SpacParseResult {
  page: SpacPage
  next: number
}

export interface SpacStream {
  frames: Bytes[]
  configFrames: Bytes[]
}

const DEFAULT_SPAC_ASC = new Uint8Array([0x13, 0x88])

export const DEFAULT_SPAC_AUDIO_CONFIG: AacStreamConfig = {
  asc: DEFAULT_SPAC_ASC,
  sampleRate: 44100,
  channels: 2,
  samplesPerFrame: 2048,
  objectType: MPEG4_AUDIO_OBJECT_TYPE,
}

export function spacVarintLength(first: number): number {
  if (first < 0x80) return 2
  if (first < 0xc0) return 3
  if (first < 0xe0) return 4
  return 5
}

export function isSpACHeader(header: Bytes): boolean {
  return header.length >= 4 && header[0] === 0x53 && header[1] === 0x70 && header[2] === 0x41 && header[3] === 0x43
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

function findMagic(data: Bytes, offset: number): number {
  for (let index = offset; index + 4 <= data.length; index += 1) {
    if (data[index] === 0x53 && data[index + 1] === 0x70 && data[index + 2] === 0x41 && data[index + 3] === 0x43) return index
  }
  return -1
}

export function parseSpACPage(data: Bytes, start: number): SpacParseResult {
  if (start + 6 > data.length || !isSpACHeader(data.subarray(start, start + 4))) {
    throw new Error("SpAC page header at byte " + start + " is truncated")
  }
  const flags: number = data[start + 4]
  const config: boolean = (flags & 0x80) !== 0
  const count: number = data[start + 5]
  let position: number = start + 6
  if (!config) {
    if (position >= data.length) throw new Error("SpAC page at byte " + start + " is truncated")
    position += spacVarintLength(data[position])
  }
  const sizes: number[] = []
  let accumulated = 0
  for (let index = 0; index < count; index += 1) {
    if (position >= data.length) throw new Error("SpAC frame size table at byte " + start + " is truncated")
    const value: number = data[position]
    position += 1
    accumulated += value
    if (value !== 0xff) {
      sizes.push(accumulated)
      accumulated = 0
    }
  }
  if (accumulated !== 0) throw new Error("SpAC frame size table at byte " + start + " ends inside a size")
  let prefix: Bytes = new Uint8Array(0)
  if ((flags & 1) !== 0) {
    if (position >= data.length) throw new Error("SpAC frame prefix at byte " + start + " is truncated")
    prefix = new Uint8Array([data[position]])
    position += 1
  }
  const frames: Bytes[] = []
  for (const size of sizes) {
    if (position + size > data.length) throw new Error("SpAC frame at byte " + position + " is truncated")
    const frame = new Uint8Array(size + prefix.length)
    frame.set(prefix, 0)
    frame.set(data.subarray(position, position + size), prefix.length)
    frames.push(frame)
    position += size
  }
  if (position + 4 > data.length) throw new Error("SpAC checksum at byte " + position + " is truncated")
  return { page: { flags, frames, config }, next: position + 4 }
}

export function parseSpACStream(data: Bytes): SpacStream {
  const frames: Bytes[] = []
  const configFrames: Bytes[] = []
  let offset = 0
  while (offset <= data.length) {
    const index: number = findMagic(data, offset)
    if (index < 0) break
    const parsed: SpacParseResult = parseSpACPage(data, index)
    if (parsed.page.config) configFrames.push(...parsed.page.frames)
    else frames.push(...parsed.page.frames)
    offset = parsed.next
  }
  if (frames.length === 0) throw new Error("the stream contains no SpAC audio frames")
  return { frames, configFrames }
}

export function parseSpAC(data: Bytes): Bytes[] {
  return parseSpACStream(data).frames
}

function configAsc(configFrames: Bytes[]): Bytes | null {
  if (configFrames.length !== 1) return null
  const candidate: Bytes = configFrames[0]
  if (candidate.length < 2 || candidate.length > 8) return null
  if (parseAudioSpecificConfig(candidate) === null) return null
  return candidate
}

export function resolveSpacAudioConfig(stream: SpacStream): AacStreamConfig {
  const asc: Bytes | null = configAsc(stream.configFrames)
  if (asc !== null) {
    const parsed: ParsedAacConfig | null = parseAudioSpecificConfig(asc)
    if (parsed !== null) {
      if (parsed.sbr) {
        return {
          asc,
          sampleRate: parsed.sampleRate,
          channels: parsed.channels,
          samplesPerFrame: parsed.samplesPerFrame,
          objectType: MPEG4_AUDIO_OBJECT_TYPE,
        }
      }
      if (parsed.objectType === 2 && parsed.coreChannels === 1 && parsed.sampleRate <= 24000) {
        return {
          asc,
          sampleRate: parsed.sampleRate * 2,
          channels: 2,
          samplesPerFrame: 2048,
          objectType: MPEG4_AUDIO_OBJECT_TYPE,
        }
      }
      return {
        asc,
        sampleRate: parsed.sampleRate,
        channels: parsed.channels,
        samplesPerFrame: parsed.samplesPerFrame,
        objectType: MPEG4_AUDIO_OBJECT_TYPE,
      }
    }
  }
  return { ...DEFAULT_SPAC_AUDIO_CONFIG, asc: new Uint8Array(DEFAULT_SPAC_ASC) }
}

export function spacToM4aBytes(data: Bytes): Bytes {
  const stream: SpacStream = parseSpACStream(data)
  return muxAacFrames(stream.frames, resolveSpacAudioConfig(stream))
}

export function writeADTS(frames: Bytes[]): Bytes {
  const frequencyIndex = 7
  const channels = 1
  const chunks: Bytes[] = []
  for (const frame of frames) {
    const length: number = frame.length + 7
    if (length > 0x1fff) throw new Error("SpAC frame of " + frame.length + " bytes is too large for ADTS")
    const header = new Uint8Array([
      0xff,
      0xf1,
      (1 << 6) | (frequencyIndex << 2) | (channels >> 2),
      ((channels & 3) << 6) | ((length >> 11) & 3),
      (length >> 3) & 0xff,
      ((length & 7) << 5) | 0x1f,
      0xfc,
    ])
    chunks.push(header, frame)
  }
  return concat(chunks)
}

export function convertSpACToM4A(inputPath: string, outputPath: string): void {
  const fileSize: number = FileManager.statSync(inputPath).size
  const source: FileEntity = FileEntity.openForReading(inputPath)
  const temporary: string = outputPath + ".tmp"
  let target: FileEntity | null = null
  let buffer: Bytes = new Uint8Array(0)
  let readOffset: number = 0
  const fill = (): boolean => {
    if (readOffset >= fileSize) return false
    if (!source.seek(readOffset)) throw new Error("spac: seek failed")
    const data = source.read(Math.min(1024 * 1024, fileSize - readOffset)).toUint8Array()
    if (data === null || data.length === 0) return false
    readOffset += data.length
    const next = new Uint8Array(buffer.length + data.length)
    next.set(buffer, 0)
    next.set(data, buffer.length)
    buffer = next
    return true
  }
  try {
    if (FileManager.existsSync(temporary)) FileManager.removeSync(temporary)
    target = FileEntity.openNewForWriting(temporary)
    const ftyp: Bytes = buildMp4Ftyp()
    target.write(toData(ftyp))
    target.write(toData(new Uint8Array(8)))
    const sizes: number[] = []
    const configFrames: Bytes[] = []
    let totalPayload: number = 0
    let done: boolean = false
    while (!done) {
      let index: number = findMagic(buffer, 0)
      while (index < 0) {
        if (buffer.length > 3) buffer = buffer.slice(buffer.length - 3)
        if (!fill()) {
          done = true
          break
        }
        index = findMagic(buffer, 0)
      }
      if (done) break
      if (index > 0) buffer = buffer.slice(index)
      let end: number = spacPageEnd(buffer, 0)
      while (end < 0) {
        if (!fill()) throw new Error("SpAC page at byte 0 is truncated")
        end = spacPageEnd(buffer, 0)
      }
      const parsed: SpacParseResult = parseSpACPage(buffer, 0)
      if (parsed.page.config) {
        configFrames.push(...parsed.page.frames)
      } else {
        for (const frame of parsed.page.frames) {
          target.write(toData(frame))
          sizes.push(frame.length)
          totalPayload += frame.length
        }
      }
      buffer = buffer.slice(end)
    }
    if (sizes.length === 0) throw new Error("the stream contains no SpAC audio frames")
    const config: AacStreamConfig = resolveSpacAudioConfig({ frames: [], configFrames })
    const mdatSize: number = 8 + totalPayload
    if (!target.seek(ftyp.length)) throw new Error("spac: seek failed")
    target.write(toData(buildMp4MdatHeader(mdatSize)))
    if (!target.seek(ftyp.length + mdatSize)) throw new Error("spac: seek failed")
    target.write(toData(buildMp4Moov(sizes, config, ftyp.length + 8)))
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

function toData(bytes: Bytes): Data {
  const data: Data | null = Data.fromUint8Array(bytes)
  if (data === null) throw new Error("spac: data conversion failed")
  return data
}

function spacPageEnd(data: Bytes, start: number): number {
  if (start + 6 > data.length) return -1
  if (!isSpACHeader(data.subarray(start, start + 4))) throw new Error("SpAC page header at byte " + start + " is truncated")
  const flags: number = data[start + 4]
  const config: boolean = (flags & 0x80) !== 0
  const count: number = data[start + 5]
  let position: number = start + 6
  if (!config) {
    if (position >= data.length) return -1
    position += spacVarintLength(data[position])
  }
  let frameTotal: number = 0
  let accumulated: number = 0
  for (let index = 0; index < count; index += 1) {
    if (position >= data.length) return -1
    const value: number = data[position]
    position += 1
    accumulated += value
    if (value !== 0xff) {
      frameTotal += accumulated
      accumulated = 0
    }
  }
  if (accumulated !== 0) throw new Error("SpAC frame size table at byte " + start + " ends inside a size")
  if ((flags & 1) !== 0) {
    if (position >= data.length) return -1
    position += 1
  }
  const end: number = position + frameTotal + 4
  return end > data.length ? -1 : end
}
