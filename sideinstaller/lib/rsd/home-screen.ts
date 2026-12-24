import { fromUtf8 } from "../util"
import type { ServiceOpener } from "./housearrest"
import { rsdCheckin } from "./stream"

const SYSLOG = "com.apple.syslog_relay.shim.remote"
const PAUSED = /(?:^|\s)installcoordinationd(?:[({][^)}\r\n]*[)}])?\[\d+\][^:\r\n]*:\s+-\[IXSClientConnection _remote_setIsPaused:forCoordinatorForAppWithIdentity:completion:\]: Setting isPaused to ([YN]) for \[([^/\r\n]+)\/[^\r\n]*\] requested by SpringBoard \(pid \d+\)\s*$/
const LONGEST_LINE = 4096

export function pauseRequest(line: string, identifier: string): boolean | null {
  const match = PAUSED.exec(line)
  return match === null || match[2] !== identifier ? null : match[1] === "Y"
}

export async function watchHomeScreen(
  link: ServiceOpener, identifier: string, onPause: (paused: boolean) => void,
): Promise<() => Promise<void>> {
  const stream = await link.open(SYSLOG)
  let paused = false
  let closed = false
  const change = (next: boolean) => {
    if (closed || next === paused) return
    paused = next
    onPause(next)
  }
  const watch = async () => {
    let tail = ""
    for (;;) {
      const chunk = await stream.read()
      if (chunk === null) return
      const lines = (tail + fromUtf8(chunk)).split("\0")
      tail = (lines.pop() ?? "").slice(-LONGEST_LINE)
      for (const line of lines) {
        const request = line.includes("Setting isPaused to ") ? pauseRequest(line, identifier) : null
        if (request !== null) change(request)
      }
    }
  }
  try {
    await rsdCheckin(stream, "sideinstaller-home-screen")
  } catch (error) {
    await stream.close?.()
    throw error
  }
  void watch().catch(() => { }).then(() => change(false))
  return async () => {
    closed = true
    await stream.close?.()
  }
}
