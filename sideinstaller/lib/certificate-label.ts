import type { DeveloperCertificate } from "./apple"

export function certificateLabel(certificate: DeveloperCertificate): string {
  const name = certificate.name.length > 0 ? certificate.name : certificate.machineName ?? "unnamed"
  return certificate.serialNumber === null ? name : `${name} — ${certificate.serialNumber}`
}
