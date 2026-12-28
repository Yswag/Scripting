import { fetch } from "scripting"
import { CLIENT_ID_HEX } from "./constants"
import { decodeLoginResponse, encodeStoredLogin } from "./proto/login5"
import { sha1, type Bytes } from "./crypto"

const LOGIN5_URL = "https://login5.spotify.com/v3/login"
const USER_AGENT = "go-librespot/dev"

export interface HashcashSolution {
  suffix: Bytes
  seconds: number
  nanos: number
}

export interface Login5Session {
  username: string
  accessToken: string
  storedCredential: Bytes
  expiresAt: number
}

function trailingZeros8(value: number): number {
  if (value === 0) return 8
  let count = 0
  let current = value
  while ((current & 1) === 0) {
    count += 1
    current >>>= 1
  }
  return count
}

export function checkHashcash(hash: Bytes, length: number): boolean {
  let remaining: number = length
  let index: number = hash.length - 1
  while (index >= 0) {
    const zeros: number = trailingZeros8(hash[index])
    if (zeros >= remaining) return true
    if (zeros < 8) return false
    remaining -= 8
    index -= 1
  }
  return false
}

export function incrementHashcash(data: Bytes, index: number): void {
  data[index] = (data[index] + 1) & 0xff
  if (data[index] === 0 && index > 0) incrementHashcash(data, index - 1)
}

export function solveHashcash(loginContext: Bytes, prefix: Bytes, length: number): HashcashSolution {
  const contextHash: Bytes = sha1(loginContext)
  const suffix: Bytes = new Uint8Array(16)
  suffix.set(contextHash.subarray(12, 20), 0)
  const combined: Bytes = new Uint8Array(prefix.length + 16)
  combined.set(prefix, 0)
  const started: number = Date.now()
  while (true) {
    combined.set(suffix, prefix.length)
    const wrapped = Data.fromUint8Array(combined)
    if (wrapped === null) throw new Error("hashcash: data wrap failed")
    const output = Crypto.sha1(wrapped).toUint8Array()
    if (output === null) throw new Error("hashcash: sha1 failed")
    if (checkHashcash(output, length)) {
      const elapsed: number = Date.now() - started
      return { suffix, seconds: Math.floor(elapsed / 1000), nanos: (elapsed % 1000) * 1000000 }
    }
    incrementHashcash(suffix, 7)
    incrementHashcash(suffix, 15)
  }
}

function yieldToMain(): Promise<void> {
  return new Promise<void>((resolve): void => { setTimeout(resolve, 0) })
}

export async function solveHashcashAsync(loginContext: Bytes, prefix: Bytes, length: number): Promise<HashcashSolution> {
  const contextHash: Bytes = sha1(loginContext)
  const suffix: Bytes = new Uint8Array(16)
  suffix.set(contextHash.subarray(12, 20), 0)
  const combined: Bytes = new Uint8Array(prefix.length + 16)
  combined.set(prefix, 0)
  const started: number = Date.now()
  let iterations: number = 0
  while (true) {
    combined.set(suffix, prefix.length)
    const wrapped = Data.fromUint8Array(combined)
    if (wrapped === null) throw new Error("hashcash: data wrap failed")
    const output = Crypto.sha1(wrapped).toUint8Array()
    if (output === null) throw new Error("hashcash: sha1 failed")
    if (checkHashcash(output, length)) {
      const elapsed: number = Date.now() - started
      return { suffix, seconds: Math.floor(elapsed / 1000), nanos: (elapsed % 1000) * 1000000 }
    }
    incrementHashcash(suffix, 7)
    incrementHashcash(suffix, 15)
    iterations += 1
    if (iterations % 2048 === 0) await yieldToMain()
  }
}

async function postLogin(body: Bytes, clientToken: string): Promise<Bytes> {
  const response = await fetch(LOGIN5_URL, {
    method: "POST",
    headers: {
      "Accept": "application/x-protobuf",
      "User-Agent": USER_AGENT,
      "Client-Token": clientToken,
    },
    body,
    timeout: 60,
  })
  if (response.status !== 200) throw new Error("login5 HTTP " + response.status + ": " + (await response.text()).slice(0, 200))
  return new Uint8Array(await response.arrayBuffer())
}

export async function login5Stored(username: string, credential: Bytes, deviceId: string, clientToken: string): Promise<Login5Session> {
  let response: Bytes = await postLogin(
    encodeStoredLogin({ clientId: CLIENT_ID_HEX, deviceId, username, data: credential }),
    clientToken,
  )
  let decoded = decodeLoginResponse(response)
  if (decoded.challenges.length > 0) {
    const challenge = decoded.challenges[0]
    const solution: HashcashSolution = await solveHashcashAsync(decoded.loginContext, challenge.prefix, challenge.length)
    response = await postLogin(
      encodeStoredLogin({
        clientId: CLIENT_ID_HEX,
        deviceId,
        username,
        data: credential,
        loginContext: decoded.loginContext,
        hashcash: solution,
      }),
      clientToken,
    )
    decoded = decodeLoginResponse(response)
  }
  if (decoded.ok === null) {
    if (decoded.challenges.length > 0) throw new Error("login5: challenge was not accepted")
    throw new Error("login5 error " + decoded.error)
  }
  const ok = decoded.ok
  return {
    username: ok.username,
    accessToken: ok.accessToken,
    storedCredential: ok.storedCredential,
    expiresAt: Date.now() + ok.expiresIn * 1000,
  }
}
