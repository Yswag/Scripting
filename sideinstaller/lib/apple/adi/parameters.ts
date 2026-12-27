import type { Bytes } from "../../util"
import { fromHex } from "../../util"
import { endData, requestData, stateData } from "./tables"

export interface MatrixColumn {
  sourceByte: number
  rowMask: number
  columnMap: Bytes
}

export interface MatrixCodec {
  offset: number
  basisOffset: Bytes
  columns: MatrixColumn[]
}

export interface ResponseKeyParameters {
  inputMatrixCodecs: MatrixCodec[]
  encodedKeyMaps: Bytes[]
  decodedKeyMaps: Bytes[]
  roundKeyMasks: Bytes
}

export interface ProvisioningSpimParameters {
  key: Bytes
  iv: Bytes
}

export interface ProvisioningResponseParameters {
  spim: ProvisioningSpimParameters
  key: ResponseKeyParameters
  hashSuffix: Bytes
}

export interface ProvisioningCipherParameters {
  key: Bytes
  iv: Bytes
  inputMask: Bytes
}

export interface ProvisioningSelectorSourceParameters {
  key: Bytes
  iv: Bytes
}

export interface ProvisioningStartParameters {
  response: ProvisioningResponseParameters
  digestKey: Bytes
}

export interface ProvisioningRequestParameters {
  selector: ProvisioningCipherParameters
  hardware: Bytes
  response: ProvisioningStartParameters
}

export interface ProvisioningEndParameters {
  spim: ProvisioningSpimParameters
  responseKey: ResponseKeyParameters
  keyDerivationKey: Bytes
}

export interface ProvisioningEndPacketParameters {
  payload: ProvisioningEndParameters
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

export interface SecondaryCipherParameters {
  key: Bytes
  iv: Bytes
  whitening: Bytes
  outputMaps: Bytes[]
}

export interface GsaMixedKeyParameters {
  sources: Bytes[]
  offsets: Bytes
  mappedSources: Bytes
}

export interface GsaKeyParameters {
  secondaryCipher: SecondaryCipherParameters
  mixedKey: GsaMixedKeyParameters
}

export interface StateParameters {
  bodyKey: StateBodyKeyParameters
  schema: StateBodySchemaParameters
  seedCipher: SeedCipherParameters
  key: GsaKeyParameters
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
    const basisOffset = input.read(8)
    const columns: MatrixColumn[] = []
    for (let column = 0; column < 8; column += 1) {
      columns.push({ sourceByte: input.byte(), rowMask: input.byte(), columnMap: input.read(8) })
    }
    inputMatrixCodecs.push({ offset, basisOffset, columns })
  }
  const encodedKeyMaps: Bytes[] = []
  const decodedKeyMaps: Bytes[] = []
  for (let index = 0; index < 4; index += 1) encodedKeyMaps.push(input.read(8))
  for (let index = 0; index < 4; index += 1) decodedKeyMaps.push(input.read(8))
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
  return {
    selector,
    hardware,
    response: { response: { spim, key, hashSuffix }, digestKey },
  }
}

function readSelectorSource(): ProvisioningSelectorSourceParameters {
  const source = new Reader(fromHex(requestData).subarray(988))
  return { key: source.read(16), iv: source.read(16) }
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
  const secondaryCipher: SecondaryCipherParameters = {
    key: input.read(16),
    iv: input.read(16),
    whitening: input.read(16),
    outputMaps: [0, 1, 2, 3].map(() => input.read(8)),
  }
  const sources: Bytes[] = []
  for (let index = 0; index < 16; index += 1) sources.push(input.read(3))
  const offsets = input.read(16)
  const mappedSources = input.read(8)
  return {
    bodyKey,
    schema: { fieldMask, outerTag, recordTags },
    seedCipher,
    key: { secondaryCipher, mixedKey: { sources, offsets, mappedSources } },
  }
}

export const request: ProvisioningRequestParameters = readRequest()
export const selectorSource: ProvisioningSelectorSourceParameters = readSelectorSource()
export const end: ProvisioningEndPacketParameters = readEnd()
export const state: StateParameters = readState()
