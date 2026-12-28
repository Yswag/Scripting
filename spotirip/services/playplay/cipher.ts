import { createCipherKernel, type CipherKernel } from "./kernel"
import { loadCipherTables } from "./tables"
import { seekCipherStateInto, deriveCipherState } from "./ciphervm"
import { loadCipherTransform, transformCipherStateInto } from "./transform"

export const CIPHER_CONTEXT_SIZE: number = 0x310
export const CIPHER_STATE_SIZE: number = 744

export type BlockTransform = (stateWords: Uint32Array, outWords: Uint32Array) => void

export interface CipherOps {
  seek: (state: Uint8Array, stateWords: Uint32Array, counterWords: Uint32Array, block: number) => void
  transform: (state: Uint8Array, stateWords: Uint32Array, counterWords: Uint32Array) => void
}

let cachedKernel: CipherKernel | null = null

export function resetCipherKernel(): void {
  cachedKernel = null
}

export function sharedCipherKernel(): CipherKernel {
  if (cachedKernel === null) cachedKernel = createCipherKernel(loadCipherTables(), loadCipherTransform())
  return cachedKernel
}

function sharedBlockTransform(): BlockTransform {
  return sharedCipherKernel().blockTransform
}

function readU64At(bytes: Uint8Array, offset: number): number {
  const low: number = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)
  const high: number = bytes[offset + 4] | (bytes[offset + 5] << 8) | (bytes[offset + 6] << 16) | (bytes[offset + 7] << 24)
  return (low >>> 0) + (high >>> 0) * 0x100000000
}

export function defaultCipherOps(blockTransform: BlockTransform = sharedBlockTransform()): CipherOps {
  return {
    seek: (state: Uint8Array, stateWords: Uint32Array, counterWords: Uint32Array, block: number): void => {
      seekCipherStateInto(state, block)
      blockTransform(stateWords, counterWords)
    },
    transform: (state: Uint8Array, stateWords: Uint32Array, counterWords: Uint32Array): void => {
      transformCipherStateInto(state)
      blockTransform(stateWords, counterWords)
    },
  }
}

export class PlayPlayCipher {
  header: Uint8Array
  state: Uint8Array
  stateWords: Uint32Array
  initial: Uint8Array
  counter: Uint8Array
  counterWords: Uint32Array
  currentBlock: number
  private ops: Partial<CipherOps>
  private blockTransform: BlockTransform

  constructor(context: Uint8Array, ops: Partial<CipherOps> = {}, blockTransform?: BlockTransform) {
    if (context.length !== CIPHER_CONTEXT_SIZE) throw new Error("cipher context must be 784 bytes")
    this.ops = ops
    this.blockTransform = blockTransform ?? sharedBlockTransform()
    this.header = context.slice(0, 12)
    this.state = context.slice(12, 12 + CIPHER_STATE_SIZE)
    this.stateWords = new Uint32Array(this.state.buffer, this.state.byteOffset, 186)
    this.initial = this.state.slice()
    this.counter = context.slice(0x2f4, 0x304)
    this.counterWords = new Uint32Array(this.counter.buffer, this.counter.byteOffset, 4)
    this.currentBlock = readU64At(context, 0x308)
  }

  context(): Uint8Array {
    const context: Uint8Array = new Uint8Array(CIPHER_CONTEXT_SIZE)
    context.set(this.header, 0)
    context.set(this.state, 12)
    context.set(this.counter, 0x2f4)
    const block: number = this.currentBlock
    const low: number = block >>> 0
    const high: number = Math.floor(block / 0x100000000)
    context[0x308] = low & 0xff
    context[0x309] = (low >>> 8) & 0xff
    context[0x30a] = (low >>> 16) & 0xff
    context[0x30b] = (low >>> 24) & 0xff
    context[0x30c] = high & 0xff
    context[0x30d] = (high >>> 8) & 0xff
    context[0x30e] = (high >>> 16) & 0xff
    context[0x30f] = (high >>> 24) & 0xff
    return context
  }

  prime(): void {
    this.blockTransform(this.stateWords, this.counterWords)
  }

  seekTo(offset: number): void {
    const block: number = Math.floor(offset / 16)
    if (block === this.currentBlock) return
    const seek = this.ops.seek
    if (seek === undefined) throw new Error("cipher seek to block " + block + " is unavailable")
    const target: Uint8Array = this.initial.slice()
    const targetWords: Uint32Array = new Uint32Array(target.buffer, target.byteOffset, 186)
    seek(target, targetWords, this.counterWords, block)
    this.state.set(target)
    this.currentBlock = block
  }

  advance(): void {
    const state: Uint8Array = this.state
    const old: number = state[736] | (state[737] << 8)
    if (old === 0) {
      const transform = this.ops.transform
      if (transform === undefined) throw new Error("extended cipher state transition is unavailable")
      transform(state, this.stateWords, this.counterWords)
    }
    const next: number = (old - 1) & 0xffff
    state[736] = next & 0xff
    state[737] = next >>> 8
    state[15] = state[0xe0 + state[15]]
    if ((old & 0xff) === 0) state[14] = state[0x1e0 + state[14]]
  }

  decrypt(offset: number, data: Uint8Array): void {
    if (data.length === 0) return
    this.seekTo(offset)
    let position: number = offset % 16
    let cursor: number = 0
    while (cursor < data.length) {
      const available: number = 16 - position
      const count: number = Math.min(available, data.length - cursor)
      for (let index = 0; index < count; index += 1) {
        data[cursor + index] ^= this.counter[position + index]
      }
      cursor += count
      position = 0
      if (count === available) {
        this.advance()
        this.blockTransform(this.stateWords, this.counterWords)
        this.currentBlock += 1
      }
    }
  }
}

export function openCipherFromState(state: Uint8Array): PlayPlayCipher {
  if (state.length !== CIPHER_STATE_SIZE) throw new Error("cipher state must be 744 bytes")
  const context: Uint8Array = new Uint8Array(CIPHER_CONTEXT_SIZE)
  context.set(state, 12)
  const cipher: PlayPlayCipher = new PlayPlayCipher(context, defaultCipherOps())
  cipher.prime()
  return cipher
}

export function openCipherFromKey(key: Uint8Array): PlayPlayCipher {
  return openCipherFromState(deriveCipherState(key))
}
