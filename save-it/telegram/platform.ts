import type { ICorePlatform } from "@mtcute/core"

export class ScriptingPlatform implements ICorePlatform {
  beforeExit(fn: () => void): () => void {
    return () => {}
  }

  log(color: number, level: number, tag: string, fmt: string, args: unknown[]): void {
    console.log(`[${tag}] ${fmt}`, ...args)
  }

  getDefaultLogLevel(): number | null {
    return null
  }

  getDeviceModel(): string {
    return "Scripting/iOS"
  }
}
