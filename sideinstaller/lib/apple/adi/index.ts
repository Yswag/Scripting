import type { Bytes } from "../../util"
import { fromBase64, sha1, toBase64, utf8 } from "../../util"
import { ADI_PLATFORM_ID, createProfile, importProfile, otpCounter, type AdiPlatform, type AdiProfile } from "./profile"
import { ProvisioningSession } from "./provisioning"

export type { AdiPlatform }

export const WINDOWS_ADI_PLATFORM = ADI_PLATFORM_ID.windows

export interface AdiHeaders {
  otp: string
  mid: string
}

export interface AdiMachine {
  readonly adiPb: string | null
  mint(seconds: number): AdiHeaders | null
  startProvisioning(spimBase64: string, seconds: number): string
  finishProvisioning(ptmBase64: string, trustKeyBase64: string): string
}

export function adiHardware(identifier: Bytes): Bytes {
  const prefix = utf8("sideinstaller:adi:hardware:v1\u0000")
  const material = new Uint8Array(prefix.length + identifier.length)
  material.set(prefix, 0)
  material.set(identifier, prefix.length)
  return sha1(material)
}

export function openAdiMachine(identifier: Bytes, adiPbBase64: string | null, platform: AdiPlatform = "mac"): AdiMachine {
  const hardware = adiHardware(identifier)
  let profile: AdiProfile | null = null
  let current: string | null = null
  if (adiPbBase64 !== null && adiPbBase64 !== "") {
    try {
      profile = importProfile(fromBase64(adiPbBase64), hardware)
      current = adiPbBase64
    } catch {
      profile = null
    }
  }
  let session: ProvisioningSession | null = null
  return {
    get adiPb(): string | null {
      return current
    },
    mint(seconds: number): AdiHeaders | null {
      if (profile === null) return null
      const counter = otpCounter(seconds)
      return { otp: profile.otpHeader(counter), mid: profile.machineIdHeader() }
    },
    startProvisioning(spimBase64: string, seconds: number): string {
      session = new ProvisioningSession(fromBase64(spimBase64), hardware, seconds, ADI_PLATFORM_ID[platform])
      return toBase64(session.request)
    },
    finishProvisioning(ptmBase64: string, trustKeyBase64: string): string {
      if (session === null) throw new Error("adi: provisioning has not been started")
      const body = session.finish(fromBase64(ptmBase64), fromBase64(trustKeyBase64))
      profile = createProfile(body)
      current = toBase64(profile.exportFile(hardware))
      session = null
      return current
    },
  }
}
