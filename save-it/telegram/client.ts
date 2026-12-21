import { ScriptingCryptoProvider } from "./crypto"
import { ScriptingTcpTransport } from "./transport"
import { ScriptingPlatform } from "./platform"
import { loadBaseRuntime, getBaseClientCtor, getStorageCtor } from "./mtcute"

export interface TelegramCredentials {
  apiId: number
  apiHash: string
}

function buildOptions(creds: TelegramCredentials) {
  return {
    apiId: creds.apiId,
    apiHash: creds.apiHash,
    crypto: new ScriptingCryptoProvider(),
    transport: new ScriptingTcpTransport(),
    platform: new ScriptingPlatform(),
    storage: new (getStorageCtor())(),
  }
}

export async function createFastClient(creds: TelegramCredentials): Promise<any> {
  await loadBaseRuntime()
  const BaseTelegramClient = getBaseClientCtor()
  return new BaseTelegramClient(buildOptions(creds))
}
