import type { SourceTarget } from "./engine-contracts"

export function sourceArchiveName(target: SourceTarget): string {
  return `${target.name}-${target.version}`.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 96) + ".ipa"
}
