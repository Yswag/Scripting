import { sha1 } from "../crypto"
import { encodeUtf8, fromBase64, toBase64, type Bytes } from "../encoding"
import { createProfile, importProfile, type AdiProfile } from "./profile"
import { createAdiDevice, requestProvisioningStart, type AdiDevice } from "./provisioning"
import { ProvisioningSession } from "./session"

export { createAdiDevice, type AdiDevice }

const OTP_LENGTH = 24
const MID_LENGTH = 60
const COUNTER_PERIOD_MS = 30_000

export interface AmdHeaders {
  otp: string
  mid: string
}

export interface ProvisioningReply {
  settingInfo: string
  transportKey: string
}

export type FinishProvisioning = (cpim: string) => Promise<ProvisioningReply>

export interface AdiMachine {
  readonly adiPb: string | null
  mint(): AmdHeaders | null
  provision(finish: FinishProvisioning): Promise<string>
}

function hardwareOf(device: AdiDevice): Bytes {
  return sha1(encodeUtf8(`amrip:adi:hardware:v1\u0000${device.identifier}\u0000${device.UUID}\u0000${device.localUUID}`))
}

export function startAdiMachine(device: AdiDevice, adiPb: string | null): AdiMachine {
  const hardware = hardwareOf(device)
  let profile: AdiProfile | null = null
  let current: string | null = null
  if (adiPb !== null && adiPb !== "") {
    try {
      profile = importProfile(fromBase64(adiPb), hardware)
      current = adiPb
    } catch {
      profile = null
    }
  }
  return {
    get adiPb(): string | null {
      return current
    },
    mint(): AmdHeaders | null {
      if (profile === null) return null
      const otp = profile.otpEnvelope(Math.floor(Date.now() / COUNTER_PERIOD_MS))
      const mid = profile.machineId
      if (otp.length !== OTP_LENGTH || mid.length !== MID_LENGTH) {
        throw new Error(`adi: unexpected AMD sizes ${otp.length}/${mid.length}`)
      }
      return { otp: toBase64(otp), mid: profile.machineIdHeader() }
    },
    async provision(finish: FinishProvisioning): Promise<string> {
      const spim = await requestProvisioningStart(device)
      const session = new ProvisioningSession(fromBase64(spim), hardware, Math.floor(Date.now() / 1000))
      const reply = await finish(toBase64(session.request))
      profile = createProfile(session.finish(fromBase64(reply.settingInfo), fromBase64(reply.transportKey)))
      current = toBase64(profile.exportFile(hardware))
      return current
    },
  }
}
