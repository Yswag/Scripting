import { startPythonHost } from "../pyhost"
import type { LockdownRecord } from "../lockdown-state"

export type DirectState = "active" | "noService" | "off" | "unknown"

export type DirectInterface = "wifi" | "hotspot" | "other" | null

export interface DirectReachability {
  state: DirectState
  interface: DirectInterface
  hasInterface: boolean
  error: string
}

export async function directReachability(record: LockdownRecord | null): Promise<DirectReachability> {
  if (record === null) return { state: "off", interface: null, hasInterface: false, error: "no lockdown pairing record" }
  try {
    const host = await startPythonHost()
    const reply = await host.directProbe({ hostId: record.hostId, systemBuid: record.systemBuid })
    return { state: reply.state, interface: reply.interface, hasInterface: reply.hasInterface, error: reply.error }
  } catch (error) {
    return { state: "unknown", interface: null, hasInterface: false, error: error instanceof Error ? error.message : String(error) }
  }
}
