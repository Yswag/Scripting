import { ProtoReader, ProtoWriter, readBytes, readString } from "./wire"

export interface HashcashChallenge {
  prefix: Uint8Array
  length: number
}

export interface LoginOk {
  username: string
  accessToken: string
  storedCredential: Uint8Array
  expiresIn: number
}

export interface LoginResponse {
  ok: LoginOk | null
  error: number
  challenges: HashcashChallenge[]
  loginContext: Uint8Array
}

export interface StoredLoginOptions {
  clientId: string
  deviceId: string
  username: string
  data: Uint8Array
  loginContext?: Uint8Array
  hashcash?: { suffix: Uint8Array; seconds: number; nanos: number }
}

export function encodeStoredLogin(options: StoredLoginOptions): Uint8Array {
  const clientInfo = new ProtoWriter()
  clientInfo.stringField(1, options.clientId)
  clientInfo.stringField(2, options.deviceId)
  const stored = new ProtoWriter()
  stored.stringField(1, options.username)
  stored.bytesField(2, options.data)
  const request = new ProtoWriter()
  request.messageField(1, clientInfo)
  if (options.loginContext !== undefined) request.bytesField(2, options.loginContext)
  if (options.hashcash !== undefined) {
    const duration = new ProtoWriter()
    duration.varintField(1, options.hashcash.seconds)
    duration.varintField(2, options.hashcash.nanos)
    const solution = new ProtoWriter()
    solution.bytesField(1, options.hashcash.suffix)
    solution.messageField(2, duration)
    const solutions = new ProtoWriter()
    solutions.messageField(1, solution)
    request.messageField(3, solutions)
  }
  request.messageField(100, stored)
  return request.finish()
}

export function decodeLoginResponse(bytes: Uint8Array): LoginResponse {
  const result: LoginResponse = { ok: null, error: 0, challenges: [], loginContext: new Uint8Array(0) }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1 && field.bytes !== undefined) {
      const ok: LoginOk = { username: "", accessToken: "", storedCredential: new Uint8Array(0), expiresIn: 0 }
      const okReader = new ProtoReader(field.bytes)
      for (let item = okReader.next(); item !== null; item = okReader.next()) {
        if (item.field === 1) ok.username = readString(item)
        else if (item.field === 2) ok.accessToken = readString(item)
        else if (item.field === 3) ok.storedCredential = readBytes(item)
        else if (item.field === 4 && item.int !== undefined) ok.expiresIn = Number(item.int)
      }
      result.ok = ok
    } else if (field.field === 2 && field.int !== undefined) {
      result.error = Number(field.int)
    } else if (field.field === 3 && field.bytes !== undefined) {
      const challenges = new ProtoReader(field.bytes)
      for (let item = challenges.next(); item !== null; item = challenges.next()) {
        if (item.field !== 1 || item.bytes === undefined) continue
        const challenge = new ProtoReader(item.bytes)
        for (let entry = challenge.next(); entry !== null; entry = challenge.next()) {
          if (entry.field !== 1 || entry.bytes === undefined) continue
          const hashcash = new ProtoReader(entry.bytes)
          const decoded: HashcashChallenge = { prefix: new Uint8Array(0), length: 0 }
          for (let value = hashcash.next(); value !== null; value = hashcash.next()) {
            if (value.field === 1) decoded.prefix = readBytes(value)
            else if (value.field === 2 && value.int !== undefined) decoded.length = Number(value.int)
          }
          result.challenges.push(decoded)
        }
      }
    } else if (field.field === 5) {
      result.loginContext = readBytes(field)
    }
  }
  return result
}
