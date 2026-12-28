import { readPlayPlayAsset } from "./resources"

export interface CipherTransform {
  add1: number
  xor1: number
  mul1: number
  mask1: number
  add2: number
  xor2: number
  mul2: number
  mask2: number
  stateOffset: number
  tailOffset: number
  t1: number
  t2: Uint8Array
  t3: number
  t4: Uint8Array
}

let cachedTransform: CipherTransform | null = null

function ascii(data: Uint8Array, count: number): string {
  let text = ""
  for (let index = 0; index < count; index += 1) text += String.fromCharCode(data[index])
  return text
}

export function resetCipherTransform(): void {
  cachedTransform = null
}

export function loadCipherTransform(): CipherTransform {
  if (cachedTransform !== null) return cachedTransform
  const data: Uint8Array = readPlayPlayAsset("ciphervm-transform.bin")
  if (data.length < 6 || ascii(data, 6) !== "SPCVT1") throw new Error("cipher transform: invalid resource")
  const view: DataView = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let offset: number = 6
  const readU32 = (): number => {
    const value: number = view.getUint32(offset, true)
    offset += 4
    return value
  }
  const record: CipherTransform = {
    add1: readU32(),
    xor1: readU32(),
    mul1: readU32(),
    mask1: readU32(),
    add2: readU32(),
    xor2: readU32(),
    mul2: readU32(),
    mask2: readU32(),
    stateOffset: data[offset + 1],
    tailOffset: 0,
    t1: 0,
    t2: new Uint8Array(0),
    t3: 0,
    t4: new Uint8Array(0),
  }
  offset += 2
  record.tailOffset = view.getUint16(offset, true)
  offset += 2
  if (offset + 4 + 1024 + 4 + 4096 > data.length) throw new Error("cipher transform: truncated resource")
  record.t1 = readU32()
  record.t2 = data.slice(offset, offset + 1024)
  offset += 1024
  record.t3 = readU32()
  record.t4 = data.slice(offset, offset + 4096)
  cachedTransform = record
  return record
}

function transformedByte(state: Uint8Array, record: CipherTransform): number {
  const tail: number = state[record.tailOffset]
  const first: number = state[record.stateOffset] ^ record.t1
  const index1: number = Math.imul((((first + record.add1) >>> 0) ^ record.xor1) >>> 0, record.mul1) & record.mask1
  const mixed: number = (first + record.t2[index1]) & 0xff
  const combined: number = mixed ^ tail
  const second: number = (((combined & 0xff) + 1) & 0xff) ^ tail
  const third: number = second ^ record.t3
  const index2: number = Math.imul((((third + record.add2) >>> 0) ^ record.xor2) >>> 0, record.mul2) & record.mask2
  return (third + record.t4[index2]) & 0xff
}

export function transformCipherState(state: Uint8Array): Uint8Array {
  if (state.length !== 744) throw new Error("cipher state must be 744 bytes")
  const record: CipherTransform = loadCipherTransform()
  const result: Uint8Array = new Uint8Array(state)
  result[record.stateOffset] = transformedByte(state, record)
  return result
}

export function transformCipherStateInto(state: Uint8Array): void {
  if (state.length !== 744) throw new Error("cipher state must be 744 bytes")
  const record: CipherTransform = loadCipherTransform()
  state[record.stateOffset] = transformedByte(state, record)
}
