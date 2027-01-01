import { globalStore, type Bytes } from "../util"

export interface SecretStore {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
}

export function defaultSecrets(): SecretStore {
  return {
    get: key => {
      const kc: any = (globalThis as any).Keychain
      if (typeof kc?.get === "function") return kc.get(key) ?? null
      return globalStore().get<string>(`secret.${key}`)
    },
    set: (key, value) => {
      const kc: any = (globalThis as any).Keychain
      if (typeof kc?.set === "function") {
        kc.set(key, value)
        return
      }
      globalStore().set(`secret.${key}`, value)
    },
    remove: key => {
      const kc: any = (globalThis as any).Keychain
      if (typeof kc?.remove === "function") {
        kc.remove(key)
        return
      }
      globalStore().remove(`secret.${key}`)
    },
  }
}

export function fm(): any {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new Error("this build has no file access")
  return manager
}

export function defaultBaseDir(): string {
  return `${fm().documentsDirectory}/CustomCerts`
}

export function safeSerial(serial: string): string {
  return serial.replace(/[^0-9a-fA-F]/g, "").toLowerCase() || "cert"
}

export function secretKey(serial: string): string {
  return `sideinstaller.cert.${safeSerial(serial)}`
}

export function readBytes(path: string): Bytes {
  const raw = fm().readAsBytesSync(path)
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer)
}

export function writeBytes(path: string, bytes: Bytes): void {
  fm().writeAsBytesSync(path, bytes)
}
