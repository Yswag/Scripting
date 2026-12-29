import { fromUtf8, parsePlist, writeBinaryPlist, writeXml, type Bytes, type PlistDict, type PlistValue } from "../util"

export interface LockdownRecord {
  hostId: string
  systemBuid: string
  hostCertificate: Bytes
  hostPrivateKey: Bytes
  deviceCertificate: Bytes
  escrowBag: Bytes | null
  wifiMacAddress: string
  udid: string
  deviceName: string
  productType: string
  productVersion: string
}

export interface LockdownDevice {
  name: string
  udid: string
}

const RECORD_KEY = "direct.lockdown-record"

function storedXml(): string | null {
  const keychain: any = (globalThis as any).Keychain
  if (typeof keychain?.get === "function") {
    const value = keychain.get(RECORD_KEY)
    return typeof value === "string" && value.length > 0 ? value : null
  }
  const value = Storage.get<string>(RECORD_KEY)
  return typeof value === "string" && value.length > 0 ? value : null
}

function writeXmlValue(xml: string): void {
  const keychain: any = (globalThis as any).Keychain
  if (typeof keychain?.set === "function") {
    keychain.set(RECORD_KEY, xml)
    return
  }
  Storage.set(RECORD_KEY, xml)
}

function removeValue(): void {
  const keychain: any = (globalThis as any).Keychain
  if (typeof keychain?.remove === "function") {
    keychain.remove(RECORD_KEY)
    return
  }
  Storage.remove(RECORD_KEY)
}

function parsedPlist(input: Bytes | string): PlistValue {
  try {
    return parsePlist(input)
  } catch {
    return null
  }
}

function dictionaryOf(input: Bytes | string): PlistDict {
  const parsed = parsedPlist(input)
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed) || parsed instanceof Uint8Array) {
    throw new Error("lockdown pairing file is not a plist dictionary")
  }
  return parsed as PlistDict
}

function requiredText(dict: PlistDict, key: string): string {
  const value = dict[key]
  if (typeof value !== "string" || value.length === 0) {
    if (value === undefined) throw new Error(`not a lockdown pairing file: missing ${key}`)
    throw new Error(`lockdown pairing file: ${key} is not a string`)
  }
  return value
}

function requiredData(dict: PlistDict, key: string): Bytes {
  const value = dict[key]
  if (value === undefined) throw new Error(`not a lockdown pairing file: missing ${key}`)
  if (!(value instanceof Uint8Array)) throw new Error(`lockdown pairing file: ${key} is not data`)
  return value
}

function optionalData(dict: PlistDict, key: string): Bytes | null {
  const value = dict[key]
  return value instanceof Uint8Array ? value : null
}

function optionalText(dict: PlistDict, key: string): string {
  const value = dict[key]
  return typeof value === "string" ? value : ""
}

function checkedPem(bytes: Bytes, key: string): Bytes {
  const text = fromUtf8(bytes)
  const marker = key === "HostPrivateKey" ? "PRIVATE KEY" : "CERTIFICATE"
  if (!text.includes("-----BEGIN") || !text.includes(marker)) {
    throw new Error(`lockdown pairing file: ${key} is not PEM`)
  }
  return bytes
}

export function recordFrom(input: Bytes | string): LockdownRecord {
  const dict = dictionaryOf(input)
  return {
    hostId: requiredText(dict, "HostID"),
    systemBuid: requiredText(dict, "SystemBUID"),
    hostCertificate: checkedPem(requiredData(dict, "HostCertificate"), "HostCertificate"),
    hostPrivateKey: checkedPem(requiredData(dict, "HostPrivateKey"), "HostPrivateKey"),
    deviceCertificate: checkedPem(requiredData(dict, "DeviceCertificate"), "DeviceCertificate"),
    escrowBag: optionalData(dict, "EscrowBag"),
    wifiMacAddress: optionalText(dict, "WiFiMACAddress"),
    udid: requiredText(dict, "UDID"),
    deviceName: optionalText(dict, "DeviceName"),
    productType: optionalText(dict, "ProductType"),
    productVersion: optionalText(dict, "ProductVersion"),
  }
}

export function parseLockdownRecord(input: Bytes | string): LockdownRecord {
  return recordFrom(input)
}

export function saveLockdownRecord(input: Bytes | string): LockdownRecord {
  const record = recordFrom(input)
  writeXmlValue(writeXml(dictionaryOf(input)))
  return record
}

export function loadLockdownRecord(): LockdownRecord | null {
  const xml = storedXml()
  if (xml === null) return null
  try {
    return recordFrom(xml)
  } catch {
    return null
  }
}

export type LockdownExportFormat = "xml" | "binary"

export function lockdownRecordXml(): string | null {
  return loadLockdownRecord() === null ? null : storedXml()
}

export function exportLockdownRecord(format: LockdownExportFormat): Bytes | string | null {
  const xml = lockdownRecordXml()
  if (xml === null) return null
  if (format === "xml") return xml
  return writeBinaryPlist(dictionaryOf(xml))
}

export function hasLockdownRecord(): boolean {
  return storedXml() !== null
}

export function clearLockdownRecord(): void {
  removeValue()
}

export function lockdownDeviceInfo(): LockdownDevice | null {
  const record = loadLockdownRecord()
  if (record === null) return null
  return { name: record.deviceName.length > 0 ? record.deviceName : "iPhone", udid: record.udid }
}
