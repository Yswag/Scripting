import { Script, type ScriptingApi } from "scripting"

export type AppPermission = "fileSystem" | "vpn" | "localDevVPN"

type LocaleId = "zh-Hant" | "zh-Hans" | "en"

type Reasons = Record<AppPermission, string>

const REASONS: Record<LocaleId, Reasons> = {
  en: {
    fileSystem: "Read and write IPA files, scratch files and app data to sign and install apps.",
    vpn: "Check and start the reflection VPN so the app can reach the device to install.",
    localDevVPN: "Start the local reflection network so the app can reach the device to install.",
  },
  "zh-Hant": {
    fileSystem: "讀寫 IPA、暫存檔與 App 資料，用於簽名與安裝 App。",
    vpn: "檢查並啟動反射 VPN，讓 App 能連線裝置安裝。",
    localDevVPN: "啟動本機反射網路，讓 App 能連線裝置安裝。",
  },
  "zh-Hans": {
    fileSystem: "读写 IPA、暂存文件与 App 数据，用于签名与安装 App。",
    vpn: "检查并启动反射 VPN，让 App 能连线设备安装。",
    localDevVPN: "启动本机反射网络，让 App 能连线设备安装。",
  },
}

function locale(): LocaleId {
  let tag = ""
  try {
    tag = Device.preferredLanguages?.[0] ?? Device.systemLanguageTag ?? ""
  } catch {
    tag = ""
  }
  const parts = tag.replace(/_/g, "-").split("-")
  if ((parts[0] ?? "").toLowerCase() !== "zh") return "en"
  const region = (parts[1] ?? "").toUpperCase()
  if (region === "TW" || region === "HK" || region === "MO" || /hant/i.test(tag)) return "zh-Hant"
  return "zh-Hans"
}

function reasons(keys: AppPermission[]): Partial<Record<ScriptingApi, string>> {
  const table = REASONS[locale()]
  const result: Record<string, string> = {}
  for (const key of keys) result[key] = table[key]
  return result as Partial<Record<ScriptingApi, string>>
}

async function request(keys: AppPermission[]): Promise<ScriptingApi[]> {
  const access: any = Script.requestAccess
  try {
    return await access(reasons(keys))
  } catch {
    return await access(keys)
  }
}

export function requestAppAccess(): Promise<ScriptingApi[]> {
  return request(["fileSystem", "vpn", "localDevVPN"])
}

export function requestReflectionAccess(): Promise<ScriptingApi[]> {
  return request(["vpn", "localDevVPN"])
}
