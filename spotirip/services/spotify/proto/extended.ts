import { ProtoReader, ProtoWriter, readBytes, readString } from "./wire"

export interface EntityExtensionData {
  statusCode: number
  entityUri: string
  typeUrl: string
  value: Uint8Array
}

export interface EntityExtensionDataArray {
  extensionKind: number
  extensionData: EntityExtensionData[]
}

export interface EntityQueryRequest {
  uri: string
  kinds: number[]
}

export function encodeBatchedEntityRequest(requests: EntityQueryRequest[]): Uint8Array {
  const batched = new ProtoWriter()
  for (const request of requests) {
    const entity = new ProtoWriter()
    entity.stringField(1, request.uri)
    for (const kind of request.kinds) {
      const query = new ProtoWriter()
      query.varintField(1, kind)
      entity.messageField(2, query)
    }
    batched.messageField(2, entity)
  }
  return batched.finish()
}

function decodeExtensionData(bytes: Uint8Array): EntityExtensionData {
  const data: EntityExtensionData = { statusCode: 0, entityUri: "", typeUrl: "", value: new Uint8Array(0) }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1 && field.bytes !== undefined) {
      const header = new ProtoReader(field.bytes)
      for (let item = header.next(); item !== null; item = header.next()) {
        if (item.field === 1 && item.int !== undefined) data.statusCode = Number(item.int)
      }
    } else if (field.field === 2) {
      data.entityUri = readString(field)
    } else if (field.field === 3 && field.bytes !== undefined) {
      const any = new ProtoReader(field.bytes)
      for (let item = any.next(); item !== null; item = any.next()) {
        if (item.field === 1) data.typeUrl = readString(item)
        else if (item.field === 2) data.value = readBytes(item)
      }
    }
  }
  return data
}

export function decodeBatchedExtensionResponse(bytes: Uint8Array): EntityExtensionDataArray[] {
  const arrays: EntityExtensionDataArray[] = []
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field !== 2 || field.bytes === undefined) continue
    const array: EntityExtensionDataArray = { extensionKind: 0, extensionData: [] }
    const arrayReader = new ProtoReader(field.bytes)
    for (let item = arrayReader.next(); item !== null; item = arrayReader.next()) {
      if (item.field === 2 && item.int !== undefined) array.extensionKind = Number(item.int)
      else if (item.field === 3 && item.bytes !== undefined) array.extensionData.push(decodeExtensionData(item.bytes))
    }
    arrays.push(array)
  }
  return arrays
}
