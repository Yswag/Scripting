import type { Bytes } from "../../encoding"

const MT_N = 624
const MT_M = 397
const MT_MATRIX_A = 0x9908b0df
const MT_UPPER_MASK = 0x80000000
const MT_LOWER_MASK = 0x7fffffff
const MT_INIT_MULT = 0x6c078965
const MOVIE_ID_XOR = 0x47

export function mtInitState(seed: number): Uint32Array {
  const mt = new Uint32Array(MT_N)
  mt[0] = seed >>> 0
  for (let index = 1; index < MT_N; index += 1) {
    const previous = mt[index - 1]
    mt[index] = (Math.imul(MT_INIT_MULT, previous ^ (previous >>> 30)) + index) >>> 0
  }
  return mt
}

export function mtTwist(mt: Uint32Array): void {
  for (let index = 0; index < MT_N - MT_M; index += 1) {
    const y = (mt[index] & MT_UPPER_MASK) | (mt[index + 1] & MT_LOWER_MASK)
    mt[index] = (mt[index + MT_M] ^ (y >>> 1) ^ (y & 1 ? MT_MATRIX_A : 0)) >>> 0
  }
  for (let index = MT_N - MT_M; index < MT_N - 1; index += 1) {
    const y = (mt[index] & MT_UPPER_MASK) | (mt[index + 1] & MT_LOWER_MASK)
    mt[index] = (mt[index - (MT_N - MT_M)] ^ (y >>> 1) ^ (y & 1 ? MT_MATRIX_A : 0)) >>> 0
  }
  const y = (mt[MT_N - 1] & MT_UPPER_MASK) | (mt[0] & MT_LOWER_MASK)
  mt[MT_N - 1] = (mt[MT_M - 1] ^ (y >>> 1) ^ (y & 1 ? MT_MATRIX_A : 0)) >>> 0
}

export function mtTemper(value: number): number {
  let y = value >>> 0
  y = (y ^ (y >>> 11)) >>> 0
  y = (y ^ ((y << 7) & 0x9d2c5680)) >>> 0
  y = (y ^ ((y << 15) & 0xefc60000)) >>> 0
  y = (y ^ (y >>> 18)) >>> 0
  return y
}

export function mixEntropySeed(arc4Words: number[], gtodPairs: Array<[number, number]>): number {
  if (arc4Words.length !== 3) throw new Error(`fairplay: expected 3 arc4random words, got ${arc4Words.length}`)
  if (gtodPairs.length !== 2) throw new Error(`fairplay: expected 2 gettimeofday pairs, got ${gtodPairs.length}`)
  let acc = 0x811c9dc5
  const words: number[] = arc4Words.map(word => word >>> 0)
  for (const [seconds, microseconds] of gtodPairs) {
    words.push(seconds & 0xffffffff)
    words.push(Math.floor(seconds / 0x100000000) & 0xffffffff)
    words.push(microseconds & 0xffffffff)
  }
  for (let index = 0; index < words.length; index += 1) {
    acc = (acc ^ ((words[index] + Math.imul(index, 0x9e3779b9)) >>> 0)) >>> 0
    acc = (Math.imul(acc, MT_INIT_MULT) + 1) >>> 0
  }
  return acc
}

function timeOfDayPair(nowMs: number): [number, number] {
  return [Math.floor(nowMs / 1000), (nowMs % 1000) * 1000]
}

export function isValidMovieId(movieId: bigint): boolean {
  if (movieId < 0n || movieId > 0xffffffffffffffffn) return false
  let value = movieId
  for (let index = 0; index < 8; index += 1) {
    if ((value & 0xffn) === 0n) return false
    value >>= 8n
  }
  return true
}

export class MovieIdGenerator {
  private readonly mt: Uint32Array
  private mti: number

  constructor(options: { seed?: number; mtState?: ArrayLike<number>; mti?: number } = {}) {
    this.mti = options.mti ?? 0
    if (options.mtState !== undefined) {
      if (options.mtState.length !== MT_N) throw new Error(`fairplay: mtState must have ${MT_N} words`)
      this.mt = new Uint32Array(MT_N)
      for (let index = 0; index < MT_N; index += 1) this.mt[index] = options.mtState[index] >>> 0
    } else if (options.seed !== undefined) {
      this.mt = mtInitState(options.seed)
    } else {
      const entropy = new Uint8Array(12)
      ;(globalThis as any).crypto.getRandomValues(entropy)
      const words: number[] = []
      let cursor = 0
      for (let word = 0; word < 3; word += 1) {
        words.push((entropy[cursor] | (entropy[cursor + 1] << 8) | (entropy[cursor + 2] << 16) | (entropy[cursor + 3] << 24)) >>> 0)
        cursor += 4
      }
      const first = Date.now()
      const second = first + 1
      this.mt = mtInitState(mixEntropySeed(words, [timeOfDayPair(first), timeOfDayPair(second)]))
    }
  }

  nextMovieId(): bigint {
    const out: Bytes = new Uint8Array(8)
    let position = 7
    while (position >= 0) {
      mtTwist(this.mt)
      if (this.mti >= MT_N) this.mti = 0
      const word = mtTemper(this.mt[this.mti])
      this.mti += 1
      for (const shift of [0, 8, 16, 24]) {
        const byte = ((word >>> shift) & 0xff) ^ MOVIE_ID_XOR
        if (byte === 0) continue
        out[position] = byte
        position -= 1
        if (position < 0) break
      }
    }
    let movieId = 0n
    for (const byte of out) movieId = (movieId << 8n) | BigInt(byte)
    return movieId
  }
}

export function generateMovieId(options: { seed?: number } = {}): bigint {
  return new MovieIdGenerator({ seed: options.seed }).nextMovieId()
}
