import type { Bytes } from "../encoding"

export interface AlacConfig {
  frameLength: number
  depth: number
  historyMult: number
  initialHistory: number
  riceLimit: number
  channels: number
}

const MAX_SAMPLES = 65536

export const ALAC_MAX_PACKET = 1024 * 1024

export function parseAlacConfig(cookie: Bytes): AlacConfig | null {
  if (cookie.length !== 28 || cookie[0] !== 0 || cookie[1] !== 0 || cookie[2] !== 0 || cookie[3] !== 0 || cookie[8] !== 0) return null
  const config: AlacConfig = {
    frameLength: ((cookie[4] << 24) | (cookie[5] << 16) | (cookie[6] << 8) | cookie[7]) >>> 0,
    depth: cookie[9],
    historyMult: cookie[10],
    initialHistory: cookie[11],
    riceLimit: cookie[12],
    channels: cookie[13],
  }
  const valid = config.frameLength > 0 && config.frameLength <= MAX_SAMPLES
    && (config.depth === 16 || config.depth === 20 || config.depth === 24 || config.depth === 32)
    && config.riceLimit <= 31
    && config.channels >= 1 && config.channels <= 8
  return valid ? config : null
}

export interface AlacScanner {
  offset(packet: Bytes, config: AlacConfig): number | null
  repair(packet: Uint8Array, config: AlacConfig): boolean
}

export function alacScannerFactory(): AlacScanner {
  const MAX_PACKET = 1024 * 1024
  const MASKS: number[] = []
  const KEEP: number[] = []
  for (let index = 0; index <= 24; index += 1) MASKS.push(2 ** index - 1)
  for (let index = 0; index <= 31; index += 1) KEEP.push(index === 0 ? 0 : 0xffffffff >>> (32 - index))

  const ilog2 = (value: number): number => 31 - Math.clz32(value >>> 0)

  class Bits {
    private readonly data: Bytes
    private bytePos = 0
    private acc = 0
    private bits = 0
    private bitPos = 0

    constructor(data: Bytes) {
      this.data = data
    }

    get pos(): number {
      return this.bitPos
    }

    private left(): number {
      return this.data.length * 8 - this.bitPos
    }

    private fill(count: number): boolean {
      while (this.bits < count) {
        if (this.bytePos >= this.data.length) return false
        this.acc = ((this.acc << 8) | this.data[this.bytePos]) >>> 0
        this.bytePos += 1
        this.bits += 8
      }
      return true
    }

    private read(count: number): number | null {
      if (count === 0) return 0
      if (count > 24) {
        const high = this.read(count - 16)
        if (high === null) return null
        const low = this.read(16)
        if (low === null) return null
        return high * 65536 + low
      }
      if (!this.fill(count)) return null
      const value = (this.acc >>> (this.bits - count)) & MASKS[count]
      this.bits -= count
      this.acc = KEEP[this.bits] === 0 ? 0 : (this.acc & KEEP[this.bits]) >>> 0
      this.bitPos += count
      return value
    }

    private skip(count: number): boolean {
      if (count > this.left()) return false
      if (count <= this.bits) {
        this.bits -= count
        this.acc = KEEP[this.bits] === 0 ? 0 : (this.acc & KEEP[this.bits]) >>> 0
        this.bitPos += count
        return true
      }
      this.bitPos += this.bits
      let remaining = count - this.bits
      this.acc = 0
      this.bits = 0
      const whole = Math.floor(remaining / 8)
      this.bytePos += whole
      this.bitPos += whole * 8
      remaining -= whole * 8
      if (remaining > 0) {
        if (this.bytePos >= this.data.length) return false
        this.acc = (this.data[this.bytePos] & MASKS[8 - remaining]) >>> 0
        this.bytePos += 1
        this.bits = 8 - remaining
        this.bitPos += remaining
      }
      return true
    }

    private scalar(k: number, width: number): number | null {
      if (k < 1 || k > 31 || width < 1 || width > 32) return null
      let unary = 0
      while (unary < 9) {
        if (this.bits === 0 && !this.fill(1)) return null
        const bit = (this.acc >>> (this.bits - 1)) & 1
        this.bits -= 1
        this.acc = KEEP[this.bits] === 0 ? 0 : (this.acc & KEEP[this.bits]) >>> 0
        this.bitPos += 1
        if (bit === 0) break
        unary += 1
      }
      if (unary === 9) return this.read(width)
      if (k === 1) return unary
      if (this.bits < k && !this.fill(k)) return null
      const suffix = (this.acc >>> (this.bits - k)) & MASKS[k]
      const base = unary * (2 ** k - 1)
      if (suffix > 1) {
        this.bits -= k
        this.acc = KEEP[this.bits] === 0 ? 0 : (this.acc & KEEP[this.bits]) >>> 0
        this.bitPos += k
        const value = base + suffix - 1
        return value > 0xffffffff ? null : value
      }
      const used = k - 1
      this.bits -= used
      this.acc = KEEP[this.bits] === 0 ? 0 : (this.acc & KEEP[this.bits]) >>> 0
      this.bitPos += used
      return base > 0xffffffff ? null : base
    }

    private rice(samples: number, width: number, multiplier: number, config: AlacConfig): boolean {
      let history = config.initialHistory
      let sign = 0
      let index = 0
      while (index < samples) {
        const k = Math.min(ilog2((history >>> 9) + 3), config.riceLimit)
        const raw = this.scalar(k, width)
        if (raw === null) return false
        const value = raw + sign
        if (value > 0xffffffff) return false
        sign = 0
        if (value > 65535) {
          history = 65535
        } else {
          const added = (history + Math.imul(value, multiplier)) >>> 0
          const scaled = Math.imul(history, multiplier) >>> 0
          history = (added - (scaled >>> 9)) >>> 0
        }
        index += 1
        if (history < 128 && index < samples) {
          const log = history === 0 ? 0 : ilog2(history)
          const runK = Math.min(7 - log + ((history + 16) >> 6), config.riceLimit)
          const run = this.scalar(runK, 16)
          if (run === null) return false
          if (run > samples - index) return false
          index += run
          sign = run <= 65535 ? 1 : 0
          history = 0
        }
      }
      return true
    }

    private audio(channels: number, config: AlacConfig): number | null {
      if (!this.skip(4)) return null
      if (this.read(12) !== 0) return null
      const partial = this.read(1) !== 0
      const shifted = this.read(2)
      const escape = this.read(1) !== 0
      if (shifted === null || shifted === 3) return null
      let samples = config.frameLength
      if (partial) {
        const value = this.read(32)
        if (value === null) return null
        samples = value
      }
      if (samples === 0 || samples > config.frameLength) return null
      if (escape) {
        if (shifted !== 0) return null
        return this.skip(samples * channels * config.depth) ? samples : null
      }
      const width = config.depth - shifted * 8 + (channels - 1)
      if (width <= 0 || width > 32 || config.riceLimit === 0) return null
      const shift = this.read(8)
      const weight = this.read(8)
      if (shift === null || weight === null) return null
      if (channels === 2 && weight !== 0 && shift > 31) return null
      const multipliers: number[] = []
      for (let index = 0; index < channels; index += 1) {
        const predictor = this.read(4)
        const quant = this.read(4)
        const raw = this.read(3)
        if (predictor === null || quant === null || raw === null) return null
        const multiplier = raw * config.historyMult / 4
        const order = this.read(5)
        if (order === null) return null
        if (!(predictor === 0 || predictor === 15) || quant === 0 || order >= config.frameLength) return null
        if (!this.skip(order * 16)) return null
        multipliers.push(multiplier)
      }
      if (!this.skip(samples * channels * shifted * 8)) return null
      for (const multiplier of multipliers) {
        if (!this.rice(samples, width, multiplier, config)) return null
      }
      return samples
    }

    private ancillary(tag: number): boolean {
      let bytes: number
      if (tag === 4) {
        if (!this.skip(4)) return false
        const alignBit = this.read(1)
        if (alignBit === null) return false
        const align = alignBit !== 0
        let size = this.read(8)
        if (size === null) return false
        if (size === 255) {
          const extra = this.read(8)
          if (extra === null) return false
          size += extra
        }
        if (align && !this.skip((8 - (this.pos % 8)) % 8)) return false
        bytes = size
      } else if (tag === 6) {
        let size = this.read(4)
        if (size === null) return false
        if (size === 15) {
          const extra = this.read(8)
          if (extra === null) return false
          size = 14 + extra
        }
        bytes = size
      } else {
        return false
      }
      return this.skip(bytes * 8)
    }

    scan(config: AlacConfig): number | null {
      let channels = 0
      let samples: number | null = null
      while (channels < config.channels) {
        const tag = this.read(3)
        if (tag === null) return null
        if (tag === 4 || tag === 6) {
          if (!this.ancillary(tag)) return null
          continue
        }
        let count: number
        if (tag === 0 || tag === 3) count = 1
        else if (tag === 1) count = 2
        else return null
        channels += count
        if (channels > config.channels) return null
        const current = this.audio(count, config)
        if (current === null) return null
        if (samples !== null && samples !== current) return null
        samples = current
      }
      for (;;) {
        const at = this.pos
        const tag = this.read(3)
        if (tag === null) return null
        if (tag === 7 || tag === 2 || tag === 5) return null
        if (tag === 4 || tag === 6) {
          if (!this.ancillary(tag)) return at
        } else {
          return at
        }
      }
    }
  }

  const offset = (packet: Bytes, config: AlacConfig): number | null => {
    if (packet.length > MAX_PACKET) return null
    return new Bits(packet).scan(config)
  }

  const repair = (packet: Uint8Array, config: AlacConfig): boolean => {
    const end = offset(packet, config)
    if (end === null) return false
    for (let bit = end; bit < end + 3; bit += 1) packet[Math.floor(bit / 8)] |= 1 << (7 - (bit % 8))
    const pad = end + 3
    const byte = Math.floor(pad / 8)
    if (pad % 8 !== 0) {
      packet[byte] &= 0xff << (8 - (pad % 8))
      for (let index = byte + 1; index < packet.length; index += 1) packet[index] = 0
    } else {
      for (let index = byte; index < packet.length; index += 1) packet[index] = 0
    }
    return true
  }

  return { offset, repair }
}

export const alacScannerSource = `(${alacScannerFactory.toString()})()`
