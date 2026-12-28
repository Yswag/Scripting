const N: number = 16
const FOLD: number = 16
const INIT_KONST: number = 0x6996c53a
const KEYP: number = 13

function rotl(value: number, bits: number): number {
  const shift: number = bits & 31
  const v: number = value >>> 0
  return ((v << shift) | (v >>> (32 - shift))) >>> 0
}

function sbox1(w: number): number {
  let value: number = w >>> 0
  value = (value ^ (rotl(value, 5) | rotl(value, 7))) >>> 0
  value = (value ^ (rotl(value, 19) | rotl(value, 22))) >>> 0
  return value
}

function sbox2(w: number): number {
  let value: number = w >>> 0
  value = (value ^ (rotl(value, 7) | rotl(value, 22))) >>> 0
  value = (value ^ (rotl(value, 5) | rotl(value, 19))) >>> 0
  return value
}

function readLe32(data: Uint8Array, offset: number): number {
  return (
    ((data[offset] |
      (data[offset + 1] << 8) |
      (data[offset + 2] << 16) |
      (data[offset + 3] << 24)) >>>
      0)
  )
}

function writeLe32(data: Uint8Array, offset: number, value: number): void {
  data[offset] = value & 0xff
  data[offset + 1] = (value >>> 8) & 0xff
  data[offset + 2] = (value >>> 16) & 0xff
  data[offset + 3] = (value >>> 24) & 0xff
}

export class Shannon {
  private r: Uint32Array = new Uint32Array(N)
  private crc: Uint32Array = new Uint32Array(N)
  private initR: Uint32Array = new Uint32Array(N)
  private konst: number = INIT_KONST
  private sbuf: number = 0
  private mbuf: number = 0
  private nbuf: number = 0

  constructor(key: Uint8Array) {
    this.r[0] = 1
    this.r[1] = 1
    for (let index = 2; index < N; index += 1) this.r[index] = (this.r[index - 1] + this.r[index - 2]) >>> 0
    this.loadKey(key)
    this.genKonst()
    this.saveState()
  }

  private saveState(): void {
    this.initR.set(this.r)
  }

  private genKonst(): void {
    this.konst = this.r[0]
  }

  private reloadState(): void {
    this.r.set(this.initR)
  }

  private cycle(): void {
    const r: Uint32Array = this.r
    let t: number = (r[12] ^ r[13] ^ this.konst) >>> 0
    t = (sbox1(t) ^ rotl(r[0], 1)) >>> 0
    for (let index = 1; index < N; index += 1) r[index - 1] = r[index]
    r[N - 1] = t
    t = sbox2((r[2] ^ r[15]) >>> 0)
    r[0] = (r[0] ^ t) >>> 0
    this.sbuf = (t ^ r[8] ^ r[12]) >>> 0
  }

  private diffuse(): void {
    for (let index = 0; index < FOLD; index += 1) this.cycle()
  }

  private loadKey(key: Uint8Array): void {
    let offset: number = 0
    while (offset < key.length) {
      const end: number = Math.min(offset + 4, key.length)
      let word: number = 0
      for (let index = offset; index < end; index += 1) word |= key[index] << ((index - offset) * 8)
      this.r[KEYP] = (this.r[KEYP] ^ (word >>> 0)) >>> 0
      this.cycle()
      offset += 4
    }
    this.r[KEYP] = (this.r[KEYP] ^ key.length) >>> 0
    this.cycle()
    this.crc.set(this.r)
    this.diffuse()
    for (let index = 0; index < N; index += 1) this.r[index] = (this.r[index] ^ this.crc[index]) >>> 0
  }

  private crcFunc(value: number): void {
    const crc: Uint32Array = this.crc
    const t: number = (crc[0] ^ crc[2] ^ crc[15] ^ value) >>> 0
    for (let index = 1; index < N; index += 1) crc[index - 1] = crc[index]
    crc[N - 1] = t
  }

  private macFunc(value: number): void {
    this.crcFunc(value)
    this.r[KEYP] = (this.r[KEYP] ^ value) >>> 0
  }

  private partialByte(buf: Uint8Array, index: number, encrypting: boolean): void {
    const shift: number = 32 - this.nbuf
    const mask: number = 0xff
    if (encrypting) {
      this.mbuf = (this.mbuf ^ (buf[index] << shift)) >>> 0
      buf[index] = (buf[index] ^ ((this.sbuf >>> shift) & mask)) & 0xff
    } else {
      buf[index] = (buf[index] ^ ((this.sbuf >>> shift) & mask)) & 0xff
      this.mbuf = (this.mbuf ^ (buf[index] << shift)) >>> 0
    }
  }

  private process(buf: Uint8Array, encrypting: boolean): void {
    let start: number = 0
    if (this.nbuf !== 0) {
      let index: number = 0
      while (this.nbuf > 0 && index < buf.length) {
        this.partialByte(buf, index, encrypting)
        this.nbuf -= 8
        index += 1
      }
      if (this.nbuf !== 0) return
      this.macFunc(this.mbuf)
      start = index
    }
    const remaining: number = buf.length - start
    const length: number = remaining & ~3
    for (let offset = start; offset < start + length; offset += 4) {
      this.cycle()
      let word: number = readLe32(buf, offset)
      if (encrypting) {
        this.macFunc(word)
        word = (word ^ this.sbuf) >>> 0
      } else {
        word = (word ^ this.sbuf) >>> 0
        this.macFunc(word)
      }
      writeLe32(buf, offset, word)
    }
    const extra: number = remaining - length
    if (extra > 0) {
      this.cycle()
      this.mbuf = 0
      this.nbuf = 32
      for (let index = start + length; index < buf.length; index += 1) {
        this.partialByte(buf, index, encrypting)
        this.nbuf -= 8
      }
    }
  }

  encrypt(buf: Uint8Array): void {
    this.process(buf, true)
  }

  decrypt(buf: Uint8Array): void {
    this.process(buf, false)
  }

  finish(out: Uint8Array): void {
    if (this.nbuf !== 0) {
      const m: number = this.mbuf
      this.macFunc(m)
    }
    this.cycle()
    this.r[KEYP] = (this.r[KEYP] ^ INIT_KONST ^ (this.nbuf << 3)) >>> 0
    this.nbuf = 0
    for (let index = 0; index < N; index += 1) this.r[index] = (this.r[index] ^ this.crc[index]) >>> 0
    this.diffuse()
    let offset: number = 0
    while (offset < out.length) {
      this.cycle()
      const end: number = Math.min(offset + 4, out.length)
      if (end - offset === 4) {
        writeLe32(out, offset, this.sbuf)
      } else {
        for (let index = offset; index < end; index += 1) {
          out[index] = (this.sbuf >>> (8 * (index - offset))) & 0xff
        }
      }
      offset += 4
    }
  }

  nonce(nonce: Uint8Array): void {
    this.reloadState()
    this.konst = INIT_KONST
    this.loadKey(nonce)
    this.genKonst()
    this.nbuf = 0
  }

  nonceU32(value: number): void {
    const nonce: Uint8Array = new Uint8Array(4)
    nonce[0] = (value >>> 24) & 0xff
    nonce[1] = (value >>> 16) & 0xff
    nonce[2] = (value >>> 8) & 0xff
    nonce[3] = value & 0xff
    this.nonce(nonce)
  }
}
