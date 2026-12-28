import type { Bytes } from "./bytes"
import { asciiBytes, be16, be32, concatBytes, writeBe32 } from "./bytes"

export interface AacStreamConfig {
  asc: Bytes
  sampleRate: number
  channels: number
  samplesPerFrame: number
  objectType: number
}

export interface ParsedAacConfig {
  asc: Bytes
  objectType: number
  coreSampleRate: number
  coreChannels: number
  sampleRate: number
  channels: number
  samplesPerFrame: number
  sbr: boolean
  ps: boolean
}

export interface AdtsStream {
  frames: Bytes[]
  config: AacStreamConfig
}

export const MPEG4_AUDIO_OBJECT_TYPE = 0x40

const SAMPLE_RATES: number[] = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000,
  22050, 16000, 12000, 11025, 8000, 7350,
]

const CHANNEL_COUNTS: number[] = [0, 1, 2, 3, 4, 5, 6, 8]

class BitWriter {
  private bytes: number[] = []
  private position = 0

  write(value: number, count: number): void {
    for (let index = count - 1; index >= 0; index -= 1) this.push((value >> index) & 1)
  }

  private push(bit: number): void {
    if (this.position === 0) this.bytes.push(0)
    this.bytes[this.bytes.length - 1] |= bit << (7 - this.position)
    this.position = (this.position + 1) & 7
  }

  toBytes(): Bytes {
    return new Uint8Array(this.bytes)
  }
}

class BitReader {
  private data: Bytes
  private position = 0

  constructor(data: Bytes) {
    this.data = data
  }

  bits(count: number): number {
    if (this.position + count > this.data.length * 8) throw new Error("mp4: truncated AudioSpecificConfig")
    let value = 0
    for (let index = 0; index < count; index += 1) {
      const byte: number = this.data[this.position >> 3]
      const bit: number = (byte >> (7 - (this.position & 7))) & 1
      value = (value << 1) | bit
      this.position += 1
    }
    return value
  }
}

function writeObjectType(writer: BitWriter, objectType: number): void {
  if (objectType < 32) {
    writer.write(objectType, 5)
    return
  }
  writer.write(31, 5)
  writer.write(objectType - 32, 6)
}

function readObjectType(reader: BitReader): number {
  const value: number = reader.bits(5)
  return value === 31 ? 32 + reader.bits(6) : value
}

function readFrequency(reader: BitReader): number {
  const index: number = reader.bits(4)
  if (index === 15) {
    const rate: number = reader.bits(24)
    if (rate <= 0) throw new Error("mp4: invalid explicit AAC sample rate")
    return rate
  }
  const rate: number | undefined = SAMPLE_RATES[index]
  if (rate === undefined) throw new Error("mp4: invalid AAC sample rate index")
  return rate
}

function readFrameSamples(reader: BitReader, base: number): number {
  const frameLengthFlag: number = reader.bits(1)
  const dependsOnCoreCoder: number = reader.bits(1)
  if (dependsOnCoreCoder === 1) reader.bits(14)
  reader.bits(1)
  return frameLengthFlag === 1 ? Math.round(base * 960 / 1024) : base
}

export function buildAudioSpecificConfig(objectType: number, sampleRate: number, channels: number): Bytes {
  const writer = new BitWriter()
  writeObjectType(writer, objectType)
  const index: number = SAMPLE_RATES.indexOf(sampleRate)
  if (index >= 0) {
    writer.write(index, 4)
  } else {
    writer.write(15, 4)
    writer.write(sampleRate, 24)
  }
  writer.write(channels & 0x0f, 4)
  writer.write(0, 1)
  writer.write(0, 1)
  writer.write(0, 1)
  return writer.toBytes()
}

export function parseAudioSpecificConfig(asc: Bytes): ParsedAacConfig | null {
  if (asc.length < 2) return null
  try {
    const reader = new BitReader(asc)
    let objectType: number = readObjectType(reader)
    const firstRate: number = readFrequency(reader)
    const channelConfiguration: number = reader.bits(4)
    const coreChannels: number | undefined = CHANNEL_COUNTS[channelConfiguration]
    if (coreChannels === undefined || coreChannels === 0) return null
    let coreSampleRate: number = firstRate
    let sampleRate: number = firstRate
    let channels: number = coreChannels
    let samplesPerFrame: number = 1024
    let sbr = false
    let ps = false
    if (objectType === 5 || objectType === 29) {
      sbr = true
      ps = objectType === 29
      sampleRate = readFrequency(reader)
      objectType = readObjectType(reader)
      samplesPerFrame = 2048
      channels = ps ? 2 : coreChannels
      coreSampleRate = firstRate
    }
    if (objectType < 1 || objectType > 4) return null
    samplesPerFrame = readFrameSamples(reader, samplesPerFrame)
    return { asc, objectType, coreSampleRate, coreChannels, sampleRate, channels, samplesPerFrame, sbr, ps }
  } catch {
    return null
  }
}

export function parseADTSFrames(data: Bytes): AdtsStream {
  const frames: Bytes[] = []
  let offset = 0
  let profile = 0
  let frequencyIndex = 0
  let channelConfiguration = 0
  let sampleRate = 0
  let channels = 0
  while (offset + 7 <= data.length) {
    if (data[offset] !== 0xff || (data[offset + 1] & 0xf0) !== 0xf0) throw new Error("mp4: invalid ADTS sync word at byte " + offset)
    if (((data[offset + 1] >> 1) & 0x03) !== 0) throw new Error("mp4: invalid ADTS layer at byte " + offset)
    const protectionAbsent: number = data[offset + 1] & 1
    const currentProfile: number = (data[offset + 2] >> 6) & 0x03
    const currentFrequency: number = (data[offset + 2] >> 2) & 0x0f
    const currentChannels: number = ((data[offset + 2] & 0x01) << 2) | ((data[offset + 3] >> 6) & 0x03)
    const frameLength: number = ((data[offset + 3] & 0x03) << 11) | (data[offset + 4] << 3) | ((data[offset + 5] >> 5) & 0x07)
    const headerLength: number = protectionAbsent === 1 ? 7 : 9
    if (frameLength < headerLength || offset + frameLength > data.length) throw new Error("mp4: invalid ADTS frame length at byte " + offset)
    if ((data[offset + 6] & 0x03) !== 0) throw new Error("mp4: ADTS multiple raw data blocks are not supported")
    if (frames.length === 0) {
      profile = currentProfile
      frequencyIndex = currentFrequency
      channelConfiguration = currentChannels
      const rate: number | undefined = SAMPLE_RATES[frequencyIndex]
      const count: number | undefined = CHANNEL_COUNTS[channelConfiguration]
      if (rate === undefined) throw new Error("mp4: invalid ADTS sample rate")
      if (count === undefined || count === 0) throw new Error("mp4: invalid ADTS channel configuration")
      sampleRate = rate
      channels = count
    } else if (currentProfile !== profile || currentFrequency !== frequencyIndex || currentChannels !== channelConfiguration) {
      throw new Error("mp4: ADTS stream changes configuration")
    }
    const frame: Bytes = new Uint8Array(data.subarray(offset + headerLength, offset + frameLength))
    if (frame.length === 0) throw new Error("mp4: empty ADTS frame")
    frames.push(frame)
    offset += frameLength
  }
  if (offset !== data.length) throw new Error("mp4: truncated ADTS stream")
  if (frames.length === 0) throw new Error("mp4: no ADTS frames found")
  const asc: Bytes = buildAudioSpecificConfig(profile + 1, sampleRate, channels)
  return {
    frames,
    config: {
      asc,
      sampleRate,
      channels,
      samplesPerFrame: 1024,
      objectType: MPEG4_AUDIO_OBJECT_TYPE,
    },
  }
}

function box(kind: string, ...bodies: Bytes[]): Bytes {
  let size = 8
  for (const body of bodies) size += body.length
  const out = new Uint8Array(size)
  writeBe32(out, 0, size)
  out.set(asciiBytes(kind), 4)
  let offset = 8
  for (const body of bodies) {
    out.set(body, offset)
    offset += body.length
  }
  return out
}

function zeros(count: number): Bytes {
  return new Uint8Array(count)
}

function descriptor(tag: number, body: Bytes): Bytes {
  let header: Bytes
  if (body.length < 0x80) {
    header = new Uint8Array([0x80, 0x80, 0x80, body.length])
  } else {
    const groups: number[] = []
    let value = body.length
    while (value > 0) {
      groups.unshift(value & 0x7f)
      value = Math.floor(value / 128)
    }
    const bytes = new Uint8Array(groups.length)
    for (let index = 0; index < groups.length; index += 1) bytes[index] = groups[index] | (index < groups.length - 1 ? 0x80 : 0)
    header = bytes
  }
  return concatBytes(new Uint8Array([tag]), header, body)
}

function identityMatrix(): Bytes {
  return concatBytes(
    be32(0x00010000), be32(0), be32(0),
    be32(0), be32(0x00010000), be32(0),
    be32(0), be32(0), be32(0x40000000),
  )
}

function buildFtyp(): Bytes {
  return box("ftyp", asciiBytes("isom"), be32(512), asciiBytes("isom"), asciiBytes("iso2"), asciiBytes("mp41"))
}

function buildMvhd(durationMs: number): Bytes {
  return box("mvhd", concatBytes(
    be32(0), be32(0), be32(0),
    be32(1000), be32(durationMs),
    be32(0x00010000), be16(0x0100), be16(0),
    zeros(8),
    identityMatrix(),
    zeros(24),
    be32(2),
  ))
}

function buildTkhd(durationMs: number): Bytes {
  return box("tkhd", concatBytes(
    be32(3), be32(0), be32(0), be32(1), be32(0), be32(durationMs),
    zeros(8),
    be16(0), be16(0), be16(0x0100), be16(0),
    identityMatrix(),
    be32(0), be32(0),
  ))
}

function buildEdts(durationMs: number): Bytes {
  const elst = box("elst", concatBytes(be32(0), be32(1), be32(durationMs), be32(0), be16(1), be16(0)))
  return box("edts", elst)
}

function buildMdhd(timescale: number, duration: number): Bytes {
  return box("mdhd", concatBytes(be32(0), be32(0), be32(0), be32(timescale), be32(duration), be16(0x55c4), be16(0)))
}

function buildHdlr(): Bytes {
  return box("hdlr", concatBytes(be32(0), be32(0), asciiBytes("soun"), zeros(12), asciiBytes("SoundHandler"), new Uint8Array([0])))
}

function buildSmhd(): Bytes {
  return box("smhd", zeros(8))
}

function buildDinf(): Bytes {
  const url = box("url ", be32(1))
  const dref = box("dref", concatBytes(be32(0), be32(1), url))
  return box("dinf", dref)
}

function buildEsds(asc: Bytes, maxBitrate: number, avgBitrate: number): Bytes {
  const decoderSpecific = descriptor(5, asc)
  const decoderConfig = descriptor(4, concatBytes(
    new Uint8Array([MPEG4_AUDIO_OBJECT_TYPE, 0x15, 0, 0, 0]),
    be32(maxBitrate),
    be32(avgBitrate),
    decoderSpecific,
  ))
  const slConfig = descriptor(6, new Uint8Array([2]))
  const es = descriptor(3, concatBytes(be16(1), new Uint8Array([0]), decoderConfig, slConfig))
  return box("esds", concatBytes(be32(0), es))
}

function buildBtrt(maxBitrate: number, avgBitrate: number): Bytes {
  return box("btrt", concatBytes(be32(0), be32(maxBitrate), be32(avgBitrate)))
}

function buildMp4a(config: AacStreamConfig, maxBitrate: number, avgBitrate: number): Bytes {
  const rateValue: number = config.sampleRate > 0xffff ? 0 : config.sampleRate * 65536
  return box("mp4a", concatBytes(
    zeros(6), be16(1),
    zeros(8),
    be16(config.channels), be16(16), be16(0), be16(0),
    be32(rateValue),
    buildEsds(config.asc, maxBitrate, avgBitrate),
    buildBtrt(maxBitrate, avgBitrate),
  ))
}

function buildStsd(config: AacStreamConfig, maxBitrate: number, avgBitrate: number): Bytes {
  return box("stsd", concatBytes(be32(0), be32(1), buildMp4a(config, maxBitrate, avgBitrate)))
}

function buildStts(frameCount: number, samplesPerFrame: number): Bytes {
  return box("stts", concatBytes(be32(0), be32(1), be32(frameCount), be32(samplesPerFrame)))
}

function buildStsc(frameCount: number): Bytes {
  return box("stsc", concatBytes(be32(0), be32(1), be32(1), be32(frameCount), be32(1)))
}

function buildStsz(sizes: number[]): Bytes {
  const body = new Uint8Array(12 + sizes.length * 4)
  writeBe32(body, 0, 0)
  writeBe32(body, 4, 0)
  writeBe32(body, 8, sizes.length)
  for (let index = 0; index < sizes.length; index += 1) writeBe32(body, 12 + index * 4, sizes[index])
  return box("stsz", body)
}

function buildStco(chunkOffset: number): Bytes {
  return box("stco", concatBytes(be32(0), be32(1), be32(chunkOffset)))
}

interface MoovInput {
  frameSizes: number[]
  config: AacStreamConfig
  mediaDuration: number
  movieDuration: number
  chunkOffset: number
  maxBitrate: number
  avgBitrate: number
}

function buildMoov(input: MoovInput): Bytes {
  const stbl = box("stbl",
    buildStsd(input.config, input.maxBitrate, input.avgBitrate),
    buildStts(input.frameSizes.length, input.config.samplesPerFrame),
    buildStsc(input.frameSizes.length),
    buildStsz(input.frameSizes),
    buildStco(input.chunkOffset),
  )
  const minf = box("minf", buildSmhd(), buildDinf(), stbl)
  const mdia = box("mdia", buildMdhd(input.config.sampleRate, input.mediaDuration), buildHdlr(), minf)
  const trak = box("trak", buildTkhd(input.movieDuration), buildEdts(input.movieDuration), mdia)
  return box("moov", buildMvhd(input.movieDuration), trak)
}

function validateMuxConfig(config: AacStreamConfig): void {
  if (!Number.isInteger(config.sampleRate) || config.sampleRate <= 0) throw new Error("mp4: invalid AAC sample rate")
  if (!Number.isInteger(config.channels) || config.channels <= 0 || config.channels > 8) throw new Error("mp4: invalid AAC channel count")
  if (!Number.isInteger(config.samplesPerFrame) || config.samplesPerFrame <= 0) throw new Error("mp4: invalid AAC samples per frame")
  if (config.asc.length === 0) throw new Error("mp4: empty AudioSpecificConfig")
}

function frameDuration(config: AacStreamConfig, frameCount: number): number {
  return frameCount * config.samplesPerFrame
}

function movieDurationOf(config: AacStreamConfig, mediaDuration: number): number {
  return Math.max(1, Math.round(mediaDuration * 1000 / config.sampleRate))
}

function bitrateOf(payloadBytes: number, config: AacStreamConfig, mediaDuration: number): number {
  return Math.min(0xffffffff, Math.max(1, Math.round(payloadBytes * 8 * config.sampleRate / mediaDuration)))
}

export function buildMp4Ftyp(): Bytes {
  return buildFtyp()
}

export function buildMp4MdatHeader(size: number): Bytes {
  if (size > 0xffffffff) throw new Error("mp4: mdat exceeds the 32-bit box size")
  return concatBytes(be32(size), asciiBytes("mdat"))
}

export function buildMp4Moov(frameSizes: number[], config: AacStreamConfig, chunkOffset: number): Bytes {
  if (frameSizes.length === 0) throw new Error("mp4: no AAC frames to mux")
  validateMuxConfig(config)
  let payloadBytes = 0
  for (const size of frameSizes) {
    if (!Number.isInteger(size) || size <= 0) throw new Error("mp4: empty AAC frame")
    payloadBytes += size
  }
  const mediaDuration: number = frameDuration(config, frameSizes.length)
  const bitrate: number = bitrateOf(payloadBytes, config, mediaDuration)
  return buildMoov({
    frameSizes,
    config,
    mediaDuration,
    movieDuration: movieDurationOf(config, mediaDuration),
    chunkOffset,
    maxBitrate: bitrate,
    avgBitrate: bitrate,
  })
}

export function muxAacFrames(frames: Bytes[], config: AacStreamConfig): Bytes {
  if (frames.length === 0) throw new Error("mp4: no AAC frames to mux")
  validateMuxConfig(config)
  const frameSizes: number[] = []
  let payloadBytes = 0
  for (const frame of frames) {
    if (frame.length === 0) throw new Error("mp4: empty AAC frame")
    frameSizes.push(frame.length)
    payloadBytes += frame.length
  }
  const mediaDuration: number = frameDuration(config, frames.length)
  const bitrate: number = bitrateOf(payloadBytes, config, mediaDuration)
  const ftyp = buildFtyp()
  const base: MoovInput = {
    frameSizes,
    config,
    mediaDuration,
    movieDuration: movieDurationOf(config, mediaDuration),
    chunkOffset: 0,
    maxBitrate: bitrate,
    avgBitrate: bitrate,
  }
  const initialMoov = buildMoov(base)
  const mdatDataOffset: number = ftyp.length + initialMoov.length + 8
  const moov = buildMoov({ ...base, chunkOffset: mdatDataOffset })
  const mdatSize: number = payloadBytes + 8
  const mdatHeader = buildMp4MdatHeader(mdatSize)
  const out = new Uint8Array(ftyp.length + moov.length + mdatHeader.length + payloadBytes)
  let offset = 0
  out.set(ftyp, offset)
  offset += ftyp.length
  out.set(moov, offset)
  offset += moov.length
  out.set(mdatHeader, offset)
  offset += mdatHeader.length
  for (const frame of frames) {
    out.set(frame, offset)
    offset += frame.length
  }
  return out
}

export function muxAdtsToM4a(data: Bytes, overrides: Partial<Omit<AacStreamConfig, "objectType">> = {}): Bytes {
  const stream: AdtsStream = parseADTSFrames(data)
  return muxAacFrames(stream.frames, { ...stream.config, ...overrides })
}
