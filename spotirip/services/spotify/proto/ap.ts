import { ProtoReader, ProtoWriter, readBytes, readString } from "./wire"

export interface ApChallenge {
  gs: Uint8Array
  serverSignatureKey: number
  gsSignature: Uint8Array
}

export interface ApLoginFailed {
  errorCode: number
  retryDelay: number
  expiry: number
  description: string
}

export interface ApResponse {
  challenge: ApChallenge | null
  loginFailed: ApLoginFailed | null
}

export interface ApWelcome {
  canonicalUsername: string
  accountType: number
  credentialsType: number
  reusableAuthCredentialsType: number
  reusableAuthCredentials: Uint8Array
}

export function encodeClientHello(nonce: Uint8Array, gc: Uint8Array): Uint8Array {
  const diffieHellman = new ProtoWriter()
  diffieHellman.bytesField(10, gc)
  diffieHellman.varintField(20, 1)
  const cryptoHello = new ProtoWriter()
  cryptoHello.messageField(10, diffieHellman)
  const buildInfo = new ProtoWriter()
  buildInfo.varintField(10, 0)
  buildInfo.varintField(20, 0)
  buildInfo.varintField(30, 8)
  buildInfo.varintField(40, 127700358)
  const hello = new ProtoWriter()
  hello.messageField(10, buildInfo)
  hello.varintField(30, 0)
  hello.messageField(50, cryptoHello)
  hello.bytesField(60, nonce)
  hello.bytesField(70, new Uint8Array([0x1e]))
  return hello.finish()
}

function decodeChallenge(bytes: Uint8Array): ApChallenge {
  const result: ApChallenge = { gs: new Uint8Array(0), serverSignatureKey: 0, gsSignature: new Uint8Array(0) }
  const outer = new ProtoReader(bytes)
  for (let field = outer.next(); field !== null; field = outer.next()) {
    if (field.field === 10 && field.bytes !== undefined) {
      const crypto = new ProtoReader(field.bytes)
      for (let entry = crypto.next(); entry !== null; entry = crypto.next()) {
        if (entry.field !== 10 || entry.bytes === undefined) continue
        const dh = new ProtoReader(entry.bytes)
        for (let item = dh.next(); item !== null; item = dh.next()) {
          if (item.field === 10 && item.bytes !== undefined) result.gs = item.bytes
          else if (item.field === 20 && item.int !== undefined) result.serverSignatureKey = Number(item.int)
          else if (item.field === 30 && item.bytes !== undefined) result.gsSignature = item.bytes
        }
      }
    }
  }
  return result
}

export function decodeLoginFailed(bytes: Uint8Array): ApLoginFailed {
  const result: ApLoginFailed = { errorCode: 0, retryDelay: 0, expiry: 0, description: "" }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 10 && field.int !== undefined) result.errorCode = Number(field.int)
    else if (field.field === 20 && field.int !== undefined) result.retryDelay = Number(field.int)
    else if (field.field === 30 && field.int !== undefined) result.expiry = Number(field.int)
    else if (field.field === 40) result.description = readString(field)
  }
  return result
}

export function decodeApResponse(bytes: Uint8Array): ApResponse {
  let challenge: ApChallenge | null = null
  let loginFailed: ApLoginFailed | null = null
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 10 && field.bytes !== undefined) challenge = decodeChallenge(field.bytes)
    else if (field.field === 30 && field.bytes !== undefined) loginFailed = decodeLoginFailed(field.bytes)
  }
  return { challenge, loginFailed }
}

export function encodeClientResponsePlaintext(hmac: Uint8Array): Uint8Array {
  const dhResponse = new ProtoWriter()
  dhResponse.bytesField(10, hmac)
  const loginCryptoResponse = new ProtoWriter()
  loginCryptoResponse.messageField(10, dhResponse)
  const powResponse = new ProtoWriter()
  const cryptoResponse = new ProtoWriter()
  const plaintext = new ProtoWriter()
  plaintext.messageField(10, loginCryptoResponse)
  plaintext.messageField(20, powResponse)
  plaintext.messageField(30, cryptoResponse)
  return plaintext.finish()
}

export interface ClientResponseEncryptedOptions {
  username?: string
  token: Uint8Array
  deviceId: string
  systemInformation: string
  versionString: string
}

export function encodeClientResponseEncrypted(options: ClientResponseEncryptedOptions): Uint8Array {
  const credentials = new ProtoWriter()
  if (options.username !== undefined && options.username !== "") credentials.stringField(10, options.username)
  credentials.varintField(20, 3)
  credentials.bytesField(30, options.token)
  const systemInfo = new ProtoWriter()
  systemInfo.varintField(10, 2)
  systemInfo.varintField(60, 5)
  systemInfo.stringField(90, options.systemInformation)
  systemInfo.stringField(100, options.deviceId)
  const message = new ProtoWriter()
  message.messageField(10, credentials)
  message.messageField(50, systemInfo)
  message.stringField(70, options.versionString)
  return message.finish()
}

export function decodeApWelcome(bytes: Uint8Array): ApWelcome {
  const result: ApWelcome = {
    canonicalUsername: "",
    accountType: 0,
    credentialsType: 0,
    reusableAuthCredentialsType: 0,
    reusableAuthCredentials: new Uint8Array(0),
  }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 10) result.canonicalUsername = readString(field)
    else if (field.field === 20 && field.int !== undefined) result.accountType = Number(field.int)
    else if (field.field === 25 && field.int !== undefined) result.credentialsType = Number(field.int)
    else if (field.field === 30 && field.int !== undefined) result.reusableAuthCredentialsType = Number(field.int)
    else if (field.field === 40) result.reusableAuthCredentials = readBytes(field)
  }
  return result
}
