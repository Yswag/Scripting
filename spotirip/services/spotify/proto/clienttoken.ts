import { ProtoReader, ProtoWriter, readString } from "./wire"

export interface ClientTokenResponse {
  responseType: number
  token: string
  hasChallenges: boolean
}

export function encodeClientTokenRequest(deviceId: string, clientVersion: string, clientId: string): Uint8Array {
  const screenshotless = new ProtoWriter()
  const platform = new ProtoWriter()
  platform.messageField(5, screenshotless)
  const connectivity = new ProtoWriter()
  connectivity.messageField(1, platform)
  connectivity.stringField(2, deviceId)
  const clientData = new ProtoWriter()
  clientData.stringField(1, clientVersion)
  clientData.stringField(2, clientId)
  clientData.messageField(3, connectivity)
  const request = new ProtoWriter()
  request.varintField(1, 1)
  request.messageField(2, clientData)
  return request.finish()
}

export function decodeClientTokenResponse(bytes: Uint8Array): ClientTokenResponse {
  const result: ClientTokenResponse = { responseType: 0, token: "", hasChallenges: false }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1 && field.int !== undefined) result.responseType = Number(field.int)
    else if (field.field === 2 && field.bytes !== undefined) {
      const granted = new ProtoReader(field.bytes)
      for (let item = granted.next(); item !== null; item = granted.next()) {
        if (item.field === 1) result.token = readString(item)
      }
    } else if (field.field === 3 && field.bytes !== undefined) {
      result.hasChallenges = true
    }
  }
  return result
}
