import { openAdiPage } from "./machine"
import { createAdiDevice, requestProvisioningStart, type AdiDevice } from "./provisioning"

export { createAdiDevice, type AdiDevice }

const STORE_DSID = "-1"
const OTP_LENGTH = 24
const MID_LENGTH = 60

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
  mint(): Promise<AmdHeaders | null>
  provision(finish: FinishProvisioning): Promise<string>
  stop(): void
}

export async function startAdiMachine(device: AdiDevice, adiPb: string | null): Promise<AdiMachine> {
  const page = await openAdiPage()
  try {
    await page.call("boot", [JSON.stringify(device), adiPb ?? ""])
  } catch (error) {
    page.stop()
    throw error
  }
  let current = adiPb
  return {
    get adiPb(): string | null {
      return current
    },
    async mint(): Promise<AmdHeaders | null> {
      if (current === null) return null
      const minted = await page.callSync("otp", [STORE_DSID])
      if (!minted.ok) return null
      if (Number(minted.otpLength) !== OTP_LENGTH || Number(minted.midLength) !== MID_LENGTH) {
        throw new Error(`adi: unexpected AMD sizes ${String(minted.otpLength)}/${String(minted.midLength)}`)
      }
      return { otp: String(minted.otp), mid: String(minted.mid) }
    },
    async provision(finish: FinishProvisioning): Promise<string> {
      const spim = await requestProvisioningStart(device)
      const started = await page.callSync("start", [spim, STORE_DSID])
      if (!started.ok) throw new Error(`adi: start provisioning failed: ${String(started.error)}`)
      const reply = await finish(String(started.cpim))
      const ended = await page.callSync("end", [reply.settingInfo, reply.transportKey])
      if (!ended.ok) throw new Error(`adi: end provisioning failed: ${String(ended.error)}`)
      const stored = await page.callSync("readAdiPb", [])
      current = String(stored.adiPb)
      return current
    },
    stop(): void {
      page.stop()
    },
  }
}
