import type { Bytes } from "../encoding"
import { randomBytes, toBase64 } from "../encoding"
import { decodeStoreDeviceKey, decodeStoreSecondary, generateStoreOtp } from "./otp"
import { state } from "./parameters"
import {
  STORE_PROFILE,
  decodeBoundStateFile,
  decodeStateSeed,
  encodeBoundStateFile,
  parseStateBody,
  serializeStateBody,
  type StateBody,
} from "./state"

export interface AdiProfile {
  readonly machineId: Bytes
  otpEnvelope(counter: number): Bytes
  machineIdHeader(): string
  exportFile(hardware: Bytes): Bytes
}

export function createProfile(body: StateBody): AdiProfile {
  const seed = decodeStateSeed(body.encryptedSeed, state.seedCipher)
  const decoded = decodeStoreSecondary(body.secondary, state.secondaryCipher)
  const key = decodeStoreDeviceKey(decoded.subarray(0, 272))
  return {
    machineId: body.profileData,
    otpEnvelope(counter: number): Bytes {
      const result = new Uint8Array(24)
      result.set([0, 0, 0, 4, 0, 0, 0, 16], 0)
      result.set(generateStoreOtp(seed, counter, key), 8)
      return result
    },
    machineIdHeader(): string {
      return toBase64(body.profileData)
    },
    exportFile(hardware: Bytes): Bytes {
      const size =
        12 + 8 + 60 + body.secondary.length + 32 + 8 + 5 * 8 + (body.option !== null ? 12 : 0)
      const padding = new Uint8Array((16 - (size % 16)) % 16)
      const serialized = serializeStateBody(body, state.schema, padding)
      const prefix = randomBytes(32)
      const iv = randomBytes(16)
      return encodeBoundStateFile(3, serialized, hardware, prefix, iv)
    },
  }
}

export function importProfile(file: Bytes, hardware: Bytes): AdiProfile {
  const body = parseStateBody(decodeBoundStateFile(file, hardware), state.schema)
  if (body.profile !== STORE_PROFILE || body.secondary.length !== 272) {
    throw new Error("adi: unsupported store profile")
  }
  return createProfile(body)
}
