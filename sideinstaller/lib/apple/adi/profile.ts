import type { Bytes } from "../../util"
import { randomBytes, toBase64 } from "../../util"
import { decodeMacDeviceKey, generateMacOtp } from "./mac"
import { decodeGsaDeviceKey, generateGsaOtp } from "./otp"
import { state } from "./parameters"
import {
  GRANDSLAM_PROFILE,
  decodeBoundStateFile,
  decodeStateSeed,
  encodeBoundStateFile,
  parseStateBody,
  serializeStateBody,
  type StateBody,
} from "./state"

export type AdiPlatform = "mac" | "windows"

export const ADI_PLATFORM_ID: Record<AdiPlatform, number> = { mac: 1, windows: 2 }

export interface AdiProfile {
  readonly platform: AdiPlatform
  readonly machineId: Bytes
  otp(counter: number): Bytes
  otpEnvelope(counter: number): Bytes
  otpHeader(counter: number): string
  machineIdHeader(): string
  exportFile(hardware: Bytes): Bytes
}

export function otpCounter(seconds: number): number {
  if (seconds < 0 || Math.floor(seconds / 30) > 0xffffffff) {
    throw new Error("adi: time is outside the supported OTP counter range")
  }
  return Math.floor(seconds / 30)
}

function platformOfBody(body: StateBody): AdiPlatform {
  if (body.profile !== GRANDSLAM_PROFILE) throw new Error("adi: unsupported GrandSlam profile")
  if (body.secondary.length === 400) {
    if (body.option !== null && body.option !== 1) throw new Error("adi: unsupported GrandSlam profile platform")
    return "mac"
  }
  if (body.secondary.length === 208) {
    if (body.option !== null && body.option !== 2) throw new Error("adi: unsupported GrandSlam profile platform")
    return "windows"
  }
  throw new Error("adi: unsupported GrandSlam profile")
}

export function createProfile(body: StateBody): AdiProfile {
  const platform = platformOfBody(body)
  const seed = decodeStateSeed(body.encryptedSeed, state.seedCipher)
  const key = platform === "mac" ? decodeMacDeviceKey(body.secondary) : decodeGsaDeviceKey(body.secondary, state.key)
  const otp = (counter: number): Bytes =>
    platform === "mac" ? generateMacOtp(seed, counter, key) : generateGsaOtp(seed, counter, key)
  const otpEnvelope = (counter: number): Bytes => {
    const result = new Uint8Array(28)
    result.set([0, 0, 0, 5, 0, 0, 0, 16], 0)
    result.set(otp(counter), 8)
    result.set([0, 0, 0, ADI_PLATFORM_ID[platform]], 24)
    return result
  }
  return {
    platform,
    machineId: body.profileData,
    otp,
    otpEnvelope,
    otpHeader(counter: number): string {
      return toBase64(otpEnvelope(counter))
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
  return createProfile(body)
}
