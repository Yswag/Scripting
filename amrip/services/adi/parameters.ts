import type { Bytes } from "../encoding"
import { fromHex } from "../encoding"
import { endData, requestData, stateData, storeData, type MatrixCodec, type MatrixColumn } from "./tables"

export interface SecondaryCipherParameters {
  key: Bytes
  iv: Bytes
  whitening: Bytes
  outputMaps: number[][]
}

export interface ResponseKeyParameters {
  inputMatrixCodecs: MatrixCodec[]
  encodedKeyMaps: number[][]
  decodedKeyMaps: number[][]
  roundKeyMasks: Bytes
}

export interface ProvisioningCipherParameters {
  key: Bytes
  iv: Bytes
  inputMask: Bytes
}

export interface ProvisioningResponseParameters {
  spim: { key: Bytes; iv: Bytes }
  key: ResponseKeyParameters
  hashSuffix: Bytes
}

export interface ProvisioningRequestParameters {
  selector: ProvisioningCipherParameters
  hardware: Bytes
  response: {
    response: ProvisioningResponseParameters
    digestKey: Bytes
  }
  selectorSource: { key: Bytes; iv: Bytes }
}

export interface ProvisioningEndPacketParameters {
  payload: {
    spim: { key: Bytes; iv: Bytes }
    responseKey: ResponseKeyParameters
    keyDerivationKey: Bytes
  }
  authenticationKey: Bytes
}

export interface StateBodyKeyParameters {
  programKey: Bytes
  inputWhitening: Bytes
  outputWhitening: Bytes
}

export interface StateBodySchemaParameters {
  fieldMask: Bytes
  outerTag: number
  recordTags: number[]
}

export interface SeedCipherParameters {
  key: Bytes
  iv: Bytes
}

export interface StateParameters {
  bodyKey: StateBodyKeyParameters
  schema: StateBodySchemaParameters
  seedCipher: SeedCipherParameters
  secondaryCipher: SecondaryCipherParameters
}

class Reader {
  private cursor = 0

  constructor(private readonly bytes: Bytes) {}

  byte(): number {
    return this.bytes[this.cursor++]
  }

  word(): number {
    let result = 0
    for (let index = 0; index < 4; index += 1) result = ((result << 8) | this.byte()) >>> 0
    return result
  }

  read(length: number): Bytes {
    const out = this.bytes.slice(this.cursor, this.cursor + length)
    this.cursor += length
    return out
  }

  numbers(length: number): number[] {
    return [...this.read(length)]
  }
}

function readResponseKey(input: Reader): ResponseKeyParameters {
  const inputMatrixCodecs: MatrixCodec[] = []
  for (let index = 0; index < 4; index += 1) {
    const offset = input.byte()
    const basisOffset = input.numbers(8)
    const columns: MatrixColumn[] = []
    for (let column = 0; column < 8; column += 1) {
      columns.push({ sourceByte: input.byte(), rowMask: input.byte(), columnMap: input.numbers(8) })
    }
    inputMatrixCodecs.push({ offset, basisOffset, columns })
  }
  const encodedKeyMaps: number[][] = []
  const decodedKeyMaps: number[][] = []
  for (let index = 0; index < 4; index += 1) encodedKeyMaps.push(input.numbers(8))
  for (let index = 0; index < 4; index += 1) decodedKeyMaps.push(input.numbers(8))
  return { inputMatrixCodecs, encodedKeyMaps, decodedKeyMaps, roundKeyMasks: input.read(176) }
}

function readRequest(): ProvisioningRequestParameters {
  const data = fromHex(requestData)
  const input = new Reader(data)
  const selector = { key: input.read(16), iv: input.read(16), inputMask: input.read(16) }
  const hardware = input.read(272)
  const spim = { key: input.read(16), iv: input.read(16) }
  const key = readResponseKey(input)
  const hashSuffix = input.read(24)
  const digestKey = input.read(16)
  const source = new Reader(data.subarray(988))
  const selectorSource = { key: source.read(16), iv: source.read(16) }
  return {
    selector,
    hardware,
    response: { response: { spim, key, hashSuffix }, digestKey },
    selectorSource,
  }
}

function readEnd(): ProvisioningEndPacketParameters {
  const input = new Reader(fromHex(endData))
  const spim = { key: input.read(16), iv: input.read(16) }
  const responseKey = readResponseKey(input)
  const keyDerivationKey = input.read(16)
  const authenticationKey = input.read(16)
  return { payload: { spim, responseKey, keyDerivationKey }, authenticationKey }
}

function readState(): StateParameters {
  const input = new Reader(fromHex(stateData))
  const bodyKey = { programKey: input.read(16), inputWhitening: input.read(16), outputWhitening: input.read(16) }
  const fieldMask = input.read(16)
  const outerTag = input.word()
  const recordTags: number[] = []
  for (let index = 0; index < 6; index += 1) recordTags.push(input.word())
  const seedCipher = { key: input.read(16), iv: input.read(16) }
  const store = new Reader(fromHex(storeData))
  const secondaryCipher = {
    key: store.read(16),
    iv: store.read(16),
    whitening: store.read(16),
    outputMaps: [0, 1, 2, 3].map(() => store.numbers(8)),
  }
  return {
    bodyKey,
    schema: { fieldMask, outerTag, recordTags },
    seedCipher,
    secondaryCipher,
  }
}

export const request: ProvisioningRequestParameters = readRequest()
export const end: ProvisioningEndPacketParameters = readEnd()
export const state: StateParameters = readState()
