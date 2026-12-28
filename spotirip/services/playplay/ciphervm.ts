import { readPlayPlayAsset } from "./resources"

const STATE_SIZE: number = 744
const PAGE_SIZE: number = 4096
const MASK64: bigint = 0xffffffffffffffffn
const SCRAMBLE_ADD: bigint = 0xfb4n
const SCRAMBLE_XOR: bigint = 0xf72n
const SCRAMBLE_MUL: bigint = 0x1d9n
const SCRAMBLE_MASK: bigint = 0xfffn
const ARENA_BASE: number = 0x40001000
const KEY_OFFSET: number = 0x104fc

interface VmModel {
  kind: number
  access: number
  shift: number
  scale: number
  size: number
  target: number
  srcA: number
  srcB: number
  table: number
  table2: number
  source: number
  coefficient: bigint
  constant: bigint
}

interface VmStep {
  kind: number
  handler: number
  operandLength: number
  size: number
  baseIndex: number
  c8Index: number
  c10Index: number
  c18Index: number
  operandOffset: number
  modelIndex: number
  address: number
  value: bigint
  length: number
}

interface VmProgram {
  steps: VmStep[]
  bases: number[]
  c8s: number[]
  c10s: number[]
  c18s: number[]
  models: VmModel[]
  operands: Uint8Array
  inputAddress: number
  secondAddress: number
  outputAddress: number
  outputSize: number
  inputKind: number
}

interface CipherVM {
  program: VmProgram
  image: Uint8Array
  template: VmMemory | null
}

class VmMemory {
  private pages: Map<number, Uint8Array> = new Map()

  clone(): VmMemory {
    const copy: VmMemory = new VmMemory()
    for (const entry of this.pages) copy.pages.set(entry[0], new Uint8Array(entry[1]))
    return copy
  }

  private page(address: number): Uint8Array {
    const key: number = Math.floor(address / PAGE_SIZE)
    let page: Uint8Array | undefined = this.pages.get(key)
    if (page === undefined) {
      page = new Uint8Array(PAGE_SIZE)
      this.pages.set(key, page)
    }
    return page
  }

  read8(address: number): number {
    const page: Uint8Array | undefined = this.pages.get(Math.floor(address / PAGE_SIZE))
    if (page === undefined) return 0
    return page[address % PAGE_SIZE]
  }

  write8(address: number, value: number): void {
    this.page(address)[address % PAGE_SIZE] = value & 0xff
  }

  read32(address: number): number {
    return (
      this.read8(address) |
      (this.read8(address + 1) << 8) |
      (this.read8(address + 2) << 16) |
      (this.read8(address + 3) << 24)
    ) >>> 0
  }

  write32(address: number, value: number): void {
    this.write8(address, value)
    this.write8(address + 1, value >>> 8)
    this.write8(address + 2, value >>> 16)
    this.write8(address + 3, value >>> 24)
  }

  read(address: number, size: number): bigint {
    let value: bigint = 0n
    for (let index = 0; index < size; index += 1) value |= BigInt(this.read8(address + index)) << BigInt(index * 8)
    return value
  }

  write(address: number, size: number, value: bigint): void {
    for (let index = 0; index < size; index += 1) this.write8(address + index, Number((value >> BigInt(index * 8)) & 0xffn))
  }
}

function rol32(value: number, bits: number): number {
  const shift: number = bits & 31
  const v: number = value >>> 0
  return ((v << shift) | (v >>> (32 - shift))) >>> 0
}

function rol64(value: bigint, bits: number): bigint {
  const shift: bigint = BigInt(bits & 63)
  const v: bigint = value & MASK64
  return ((v << shift) | (v >> (64n - shift))) & MASK64
}

class VmMachine {
  memory: VmMemory
  base: number = 0
  c8: number = 0
  c10: number = 0
  c18: number = 0
  operands: Uint8Array = new Uint8Array(0)

  constructor(memory: VmMemory) {
    this.memory = memory
  }

  cell(index: number): number {
    return this.base + index * 4
  }

  r32(index: number): number {
    return this.memory.read32(this.cell(index))
  }

  w32(index: number, value: number): void {
    this.memory.write32(this.cell(index), value)
  }

  r64(index: number): bigint {
    return this.memory.read(this.cell(index), 8)
  }

  w64(index: number, value: bigint): void {
    this.memory.write(this.cell(index), 8, value & MASK64)
  }

  op(offset: number, size: number): bigint {
    let value: bigint = 0n
    for (let index = 0; index < size; index += 1) {
      const position: number = offset + index
      if (position < this.operands.length) value |= BigInt(this.operands[position]) << BigInt(index * 8)
    }
    return value
  }

  op32(offset: number, size: number): number {
    let value: number = 0
    for (let index = 0; index < size; index += 1) {
      const position: number = offset + index
      if (position < this.operands.length) value |= this.operands[position] << (index * 8)
    }
    return value >>> 0
  }

  index(offset: number): number {
    let value: number = 0
    if (offset < this.operands.length) value = this.operands[offset]
    if (offset + 1 < this.operands.length) value |= this.operands[offset + 1] << 8
    return (value & 0x8000) !== 0 ? value - 0x10000 : value
  }

  execute(handler: number): void {
    switch (handler) {
      case 1:
        this.w32(this.index(0), this.op32(2, 4))
        break
      case 2: {
        const source: number = this.index(0)
        const target: number = this.index(2)
        this.w32(target, (Math.imul(this.op32(4, 4), this.r32(source)) + this.op32(8, 4)) >>> 0)
        break
      }
      case 3: {
        const target: number = this.index(0)
        const source: number = this.index(2)
        this.w32(target, (Math.imul(this.op32(4, 4), this.r32(source)) + this.op32(8, 4)) >>> 0)
        break
      }
      case 4: {
        const source: number = this.index(0)
        const target: number = this.index(2)
        this.w64(target, (this.op(4, 8) * this.r64(source) + this.op(0xc, 8)) & MASK64)
        break
      }
      case 5: {
        const target: number = this.index(0)
        const source: number = this.index(2)
        this.w64(target, (this.op(4, 8) * this.r64(source) + this.op(0xc, 8)) & MASK64)
        break
      }
      case 6: {
        const index: number = this.index(0)
        const address: number = this.op32(2, 4) + this.r32(index) + this.c8
        this.memory.write(address, 4, BigInt(this.r32(index + 1)))
        break
      }
      case 7: {
        const index: number = this.index(0)
        const address: number = this.op32(2, 4) + this.r32(index) + this.c8
        this.memory.write(address, 2, BigInt(this.r32(index + 1)) & 0xffffn)
        break
      }
      case 8: {
        const index: number = this.index(0)
        const address: number = this.op32(2, 4) + this.r32(index) + this.c8
        this.memory.write(address, 1, BigInt(this.r32(index + 1)) & 0xffn)
        break
      }
      case 9:
        this.w64(this.index(0), (BigInt(this.c10) * this.op(2, 4) + this.op(6, 8)) & MASK64)
        break
      case 10: {
        const index: number = this.index(0)
        const offset: number = this.r32(index)
        this.w32(index, 0)
        const address: number = this.op32(2, 4) + offset + this.c8
        this.memory.write(this.cell(index), 1, this.memory.read(address, 1))
        break
      }
      case 11: {
        const index: number = this.index(0)
        this.w32(index, this.r32(index) === 0 ? 1 : 0)
        break
      }
      case 12: {
        const index: number = this.index(0)
        this.w64(index, BigInt(this.r32(index)))
        break
      }
      case 13:
        this.w32(this.index(0), (Math.imul(this.op32(2, 2), this.c10) + this.op32(4, 4)) >>> 0)
        break
      case 14: {
        const index: number = this.index(0)
        const count: number = this.r32(index + 2) & 0xff
        this.w64(index, (this.r64(index) << BigInt(count & 63)) & MASK64)
        break
      }
      case 15: {
        const index: number = this.index(0)
        const count: number = this.r32(index + 2) & 0xff
        this.w64(index, this.r64(index) >> BigInt(count & 63))
        break
      }
      case 16: {
        const index: number = this.index(0)
        const count: number = this.r32(index + 2) & 0xff
        this.w64(index, rol64(this.r64(index), count))
        break
      }
      case 17:
        break
      case 18: {
        this.memory.write(this.c18, 4, BigInt(this.r32(this.index(0))))
        break
      }
      case 19:
        this.w32(this.index(0), this.memory.read32(this.c18))
        break
      case 20: {
        const index: number = this.index(0)
        const count: number = this.r32(index + 1) & 0xff
        this.w32(index, this.r32(index) >>> (count & 31))
        break
      }
      case 21: {
        const index: number = this.index(0)
        const count: number = this.r32(index + 1) & 0xff
        this.w32(index, (this.r32(index) << (count & 31)) >>> 0)
        break
      }
      case 22: {
        const index: number = this.index(0)
        const count: number = this.r32(index + 1) & 0xff
        this.w32(index, rol32(this.r32(index), count))
        break
      }
      case 23: {
        const index: number = this.index(0)
        this.w32(index, this.r64(index) !== this.r64(index + 2) ? 1 : 0)
        break
      }
      case 24: {
        const index: number = this.index(0)
        this.w32(index, this.r32(index) & this.r32(index + 1))
        break
      }
      case 25: {
        const index: number = this.index(0)
        this.w32(index, this.r32(index) !== this.r32(index + 1) ? 1 : 0)
        break
      }
      case 26: {
        const index: number = this.index(0)
        this.w32(index, this.r32(index) > this.r32(index + 1) ? 1 : 0)
        break
      }
      case 27: {
        const index: number = this.index(0)
        this.w32(index, this.r32(index) < this.r32(index + 1) ? 1 : 0)
        break
      }
      case 28: {
        const index: number = this.index(0)
        this.w64(index, (this.r64(index) * this.r64(index + 2)) & MASK64)
        break
      }
      case 29: {
        const index: number = this.index(0)
        this.w32(index, Math.imul(this.r32(index), this.r32(index + 1)))
        break
      }
      case 30: {
        const index: number = this.index(0)
        this.w32(index, (this.r32(index) + this.r32(index + 1)) >>> 0)
        break
      }
      case 31: {
        const index: number = this.index(0)
        this.w32(index, (this.r32(index) - this.r32(index + 1)) >>> 0)
        break
      }
      case 32: {
        const index: number = this.index(0)
        this.w32(index, this.r32(index) ^ this.r32(index + 1))
        break
      }
      case 33: {
        const index: number = this.index(0)
        this.w32(index, this.r32(index) | this.r32(index + 1))
        break
      }
      case 34: {
        const index: number = this.index(0)
        this.w64(index, (this.r64(index) + this.r64(index + 2)) & MASK64)
        break
      }
      case 35: {
        const index: number = this.index(0)
        this.w64(index, (this.r64(index) - this.r64(index + 2)) & MASK64)
        break
      }
      case 36: {
        const index: number = this.index(0)
        this.w64(index, this.r64(index) & this.r64(index + 2))
        break
      }
      case 37: {
        const index: number = this.index(0)
        this.w64(index, this.r64(index) | this.r64(index + 2))
        break
      }
      case 38:
        this.w64(this.index(0), this.op(2, 8))
        break
      case 39: {
        const index: number = this.index(0)
        const offset: number = this.r32(index)
        this.w32(index, 0)
        this.w32(index, this.memory.read32(this.op32(2, 4) + offset + this.c8))
        break
      }
      case 40: {
        const index: number = this.index(0)
        const address: number = this.op32(2, 4) + this.r32(index) + this.c8
        this.w64(index, this.memory.read(address, 1))
        break
      }
      case 41: {
        const index: number = this.index(0)
        const address: number = this.op32(2, 4) + this.r32(index) + this.c8
        this.w64(index, this.memory.read(address, 8))
        break
      }
      case 42: {
        const index: number = this.index(0)
        const dividend: number = this.r32(index) | 0
        const divisor: number = this.r32(index + 1) | 0
        if (divisor === 0) {
          this.w32(index, 0)
          return
        }
        this.w32(index, (dividend % divisor) >>> 0)
        break
      }
      case 43: {
        const index: number = this.index(0)
        this.w32(index, rol32(this.r32(index), this.c10 & 0xff))
        break
      }
      default:
        break
    }
  }
}

function evaluateModel(memory: VmMemory, entry: VmModel, keyPointer: number): bigint {
  switch (entry.kind) {
    case 1: {
      const offset: number = entry.target - ARENA_BASE - KEY_OFFSET
      return memory.read(keyPointer + offset, entry.size)
    }
    case 2: {
      const a: number = memory.read32(entry.srcA)
      const b: number = memory.read32(entry.srcB)
      const address: number = entry.table + a * 2 ** entry.shift + b * entry.scale
      if (entry.access === 0) return BigInt(memory.read8(address))
      return BigInt(memory.read32(address))
    }
    case 3: {
      const a: number = memory.read32(entry.srcA)
      const b: number = memory.read32(entry.srcB)
      const t: bigint = BigInt(b) ^ memory.read(entry.table + a * 4, 4)
      const u: bigint = (((((t + SCRAMBLE_ADD) & 0xffffffffn) ^ SCRAMBLE_XOR) * SCRAMBLE_MUL) & SCRAMBLE_MASK)
      return (t + memory.read(entry.table2 + Number(u), 1)) & 0xffn
    }
    case 4:
      return memory.read(entry.source, entry.size)
    case 5:
      return (BigInt(memory.read32(entry.source)) * entry.coefficient + entry.constant) & 0xffffffffn
    default:
      return 0n
  }
}

function decodeImage(data: Uint8Array): VmMemory {
  if (data.length < 10) throw new Error("cipher vm: invalid memory image")
  let magic: string = ""
  for (let index = 0; index < 6; index += 1) magic += String.fromCharCode(data[index])
  if (magic !== "SPCVI1") throw new Error("cipher vm: invalid memory image")
  const view: DataView = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const memory: VmMemory = new VmMemory()
  const count: number = view.getUint32(6, true)
  let offset: number = 10
  for (let index = 0; index < count; index += 1) {
    if (offset + 12 > data.length) throw new Error("cipher vm: truncated memory image")
    const low: number = view.getUint32(offset, true)
    const high: number = view.getUint32(offset + 4, true)
    const address: number = high * 0x100000000 + low
    const length: number = view.getUint32(offset + 8, true)
    offset += 12
    if (offset + length > data.length) throw new Error("cipher vm: truncated memory run")
    for (let position = 0; position < length; position += 1) {
      memory.write8(address + position, data[offset + position])
    }
    offset += length
  }
  return memory
}

function decodeProgram(data: Uint8Array): VmProgram {
  if (data.length < 6) throw new Error("cipher vm: invalid program")
  let magic: string = ""
  for (let index = 0; index < 6; index += 1) magic += String.fromCharCode(data[index])
  if (magic !== "SPCVP1") throw new Error("cipher vm: invalid program")
  const view: DataView = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let offset: number = 6
  const readU32 = (): number => {
    const value: number = view.getUint32(offset, true)
    offset += 4
    return value
  }
  const readU64 = (): bigint => {
    const low: number = view.getUint32(offset, true)
    const high: number = view.getUint32(offset + 4, true)
    offset += 8
    return (BigInt(high) << 32n) | BigInt(low)
  }
  const readAddress = (): number => Number(readU64())
  const stepCount: number = readU32()
  const baseCount: number = readU32()
  const c8Count: number = readU32()
  const c10Count: number = readU32()
  const c18Count: number = readU32()
  const modelCount: number = readU32()
  const operandCount: number = readU32()
  const inputKind: number = readU32()
  const program: VmProgram = {
    steps: [],
    bases: [],
    c8s: [],
    c10s: [],
    c18s: [],
    models: [],
    operands: new Uint8Array(0),
    inputAddress: 0,
    secondAddress: 0,
    outputAddress: 0,
    outputSize: 0,
    inputKind,
  }
  program.inputAddress = readAddress()
  program.secondAddress = readAddress()
  program.outputAddress = readAddress()
  program.outputSize = readU32()
  for (let index = 0; index < baseCount; index += 1) program.bases.push(readAddress())
  for (let index = 0; index < c8Count; index += 1) program.c8s.push(readAddress())
  for (let index = 0; index < c10Count; index += 1) program.c10s.push(readU32())
  for (let index = 0; index < c18Count; index += 1) program.c18s.push(readAddress())
  for (let index = 0; index < modelCount; index += 1) {
    const entry: VmModel = {
      kind: data[offset],
      access: data[offset + 1],
      shift: data[offset + 2],
      scale: data[offset + 3],
      size: data[offset + 4],
      target: 0,
      srcA: 0,
      srcB: 0,
      table: 0,
      table2: 0,
      source: 0,
      coefficient: 0n,
      constant: 0n,
    }
    offset += 8
    entry.target = readAddress()
    entry.srcA = readAddress()
    entry.srcB = readAddress()
    entry.table = readAddress()
    entry.table2 = readAddress()
    entry.source = readAddress()
    entry.coefficient = readU64()
    entry.constant = readU64()
    program.models.push(entry)
  }
  if (offset + operandCount > data.length) throw new Error("cipher vm: truncated operands")
  program.operands = data.subarray(offset, offset + operandCount)
  offset += operandCount
  for (let index = 0; index < stepCount; index += 1) {
    if (offset >= data.length) throw new Error("cipher vm: truncated program")
    const step: VmStep = {
      kind: data[offset],
      handler: 0,
      operandLength: 0,
      size: 0,
      baseIndex: 0,
      c8Index: 0,
      c10Index: 0,
      c18Index: 0,
      operandOffset: 0,
      modelIndex: 0,
      address: 0,
      value: 0n,
      length: 0,
    }
    offset += 1
    switch (step.kind) {
      case 1:
        step.handler = view.getUint16(offset, true) & 0xff
        offset += 2
        step.baseIndex = readU32()
        step.c8Index = readU32()
        step.c10Index = readU32()
        step.c18Index = readU32()
        step.operandOffset = readU32()
        step.operandLength = data[offset]
        offset += 1
        break
      case 2:
        step.address = readAddress()
        step.size = data[offset]
        offset += 1
        step.value = readU64()
        break
      case 3:
        step.modelIndex = readU32()
        step.address = readAddress()
        step.size = data[offset]
        offset += 1
        break
      case 4:
        step.address = readAddress()
        step.value = readU64()
        step.length = readU32()
        break
      case 5:
        step.address = readAddress()
        step.length = readU32()
        break
      default:
        throw new Error("cipher vm: unknown step " + step.kind)
    }
    program.steps.push(step)
  }
  return program
}

function runProgram(program: VmProgram, memory: VmMemory, keyPointer: number): void {
  const machine: VmMachine = new VmMachine(memory)
  for (const step of program.steps) {
    switch (step.kind) {
      case 1: {
        machine.base = program.bases[step.baseIndex]
        machine.c8 = program.c8s[step.c8Index]
        machine.c10 = program.c10s[step.c10Index]
        machine.c18 = program.c18s[step.c18Index]
        machine.operands = program.operands.subarray(step.operandOffset, step.operandOffset + step.operandLength)
        machine.execute(step.handler)
        break
      }
      case 2:
        memory.write(step.address, step.size, step.value)
        break
      case 3:
        memory.write(step.address, step.size, evaluateModel(memory, program.models[step.modelIndex], keyPointer))
        break
      case 4: {
        const buffer: Uint8Array = new Uint8Array(step.length)
        const source: number = Number(step.value)
        for (let position = 0; position < step.length; position += 1) buffer[position] = memory.read8(source + position)
        for (let position = 0; position < step.length; position += 1) memory.write8(step.address + position, buffer[position])
        break
      }
      case 5:
        for (let position = 0; position < step.length; position += 1) memory.write8(step.address + position, 0)
        break
      default:
        break
    }
  }
}

let initVM: CipherVM | null = null
let seekVM: CipherVM | null = null

function loadCipherVM(programResource: string, imageResource: string): CipherVM {
  const programData: Uint8Array = readPlayPlayAsset(programResource)
  const imageData: Uint8Array = readPlayPlayAsset(imageResource)
  return { program: decodeProgram(programData), image: imageData, template: null }
}

function memoryFor(vm: CipherVM): VmMemory {
  if (vm.template === null) vm.template = decodeImage(vm.image)
  return vm.template.clone()
}

export function resetCipherVM(): void {
  initVM = null
  seekVM = null
}

function initCipherVM(): CipherVM {
  if (initVM === null) initVM = loadCipherVM("ciphervm-init-program.bin", "ciphervm-init-image.bin")
  return initVM
}

function seekCipherVM(): CipherVM {
  if (seekVM === null) seekVM = loadCipherVM("ciphervm-seek-program.bin", "ciphervm-seek-image.bin")
  return seekVM
}

function runIntoState(vm: CipherVM, memory: VmMemory, target: Uint8Array): void {
  runProgram(vm.program, memory, vm.program.inputAddress)
  for (let index = 0; index < STATE_SIZE; index += 1) {
    target[index] = memory.read8(vm.program.outputAddress + index)
  }
}

export function deriveCipherState(key: Uint8Array): Uint8Array {
  if (key.length !== 28) throw new Error("cipher key must be 28 bytes")
  const vm: CipherVM = initCipherVM()
  const memory: VmMemory = memoryFor(vm)
  for (let index = 0; index < key.length; index += 1) {
    memory.write8(vm.program.inputAddress + index, key[index])
  }
  const state: Uint8Array = new Uint8Array(STATE_SIZE)
  runIntoState(vm, memory, state)
  return state
}

export function seekCipherState(state: Uint8Array, block: number): Uint8Array {
  if (state.length !== STATE_SIZE) throw new Error("cipher state must be 744 bytes")
  const result: Uint8Array = new Uint8Array(STATE_SIZE)
  result.set(state)
  seekCipherStateInto(result, block)
  return result
}

export function seekCipherStateInto(state: Uint8Array, block: number): void {
  if (state.length !== STATE_SIZE) throw new Error("cipher state must be 744 bytes")
  const vm: CipherVM = seekCipherVM()
  const memory: VmMemory = memoryFor(vm)
  for (let index = 0; index < STATE_SIZE; index += 1) {
    memory.write8(vm.program.inputAddress + index, state[index])
  }
  memory.write(vm.program.secondAddress, 4, BigInt(block))
  runIntoState(vm, memory, state)
}
