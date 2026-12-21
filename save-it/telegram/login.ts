import { TelegramError } from "./errors"

export type CodeDelivery = "app" | "sms" | "call" | "other"

export interface LoginCodeResult {
  phoneCodeHash?: string
  delivery?: CodeDelivery
  codeLength?: number
  loggedIn?: boolean
  username?: string | null
}

export async function requestLoginCode(
  client: any,
  creds: { apiId: number; apiHash: string },
  phone: string,
): Promise<LoginCodeResult> {
  const res = await client.call({
    _: "auth.sendCode",
    phoneNumber: phone,
    apiId: creds.apiId,
    apiHash: creds.apiHash,
    settings: { _: "codeSettings" },
  })
  if (res?._ === "auth.sentCodeSuccess") {
    const user = await client.notifyLoggedIn(res.authorization)
    return { loggedIn: true, username: user?.username ?? null }
  }
  if (res?._ === "auth.sentCodePaymentRequired") {
    throw new Error("auth.sentCodePaymentRequired")
  }
  const type: any = res?.type
  return {
    phoneCodeHash: res?.phoneCodeHash,
    delivery: codeDelivery(type?._),
    codeLength: typeof type?.length === "number" && type.length > 0 ? type.length : undefined,
  }
}

function codeDelivery(typeName: unknown): CodeDelivery {
  const name = String(typeName ?? "")
  if (name === "auth.sentCodeTypeApp") return "app"
  if (/Sms|FirebaseSms/.test(name)) return "sms"
  if (/Call/.test(name)) return "call"
  return "other"
}

export async function getPasswordHint(client: any): Promise<string | null> {
  const res = await client.call({ _: "account.getPassword" })
  const hint = typeof res?.hint === "string" ? res.hint.trim() : ""
  return hint || null
}

export async function verifyLoginCode(
  client: any,
  phone: string,
  phoneCodeHash: string,
  phoneCode: string,
): Promise<{ username: string | null }> {
  const res = await client.call({
    _: "auth.signIn",
    phoneNumber: phone,
    phoneCodeHash,
    phoneCode,
  })
  if (res?._ === "auth.authorization") {
    const user = await client.notifyLoggedIn(res)
    return { username: user?.username ?? null }
  }
  if (res?._ === "auth.authorizationSignUpRequired") {
    throw new TelegramError("signUpRequired")
  }
  throw new TelegramError("signInRejected", String(res?._))
}

export async function verifyLoginPassword(
  client: any,
  password: string,
): Promise<{ username: string | null }> {
  const passwordObj = await client.call({ _: "account.getPassword" })
  const srp = await client.computeSrpParams(passwordObj, password)
  const res = await client.call({ _: "auth.checkPassword", password: srp })
  if (res?._ === "auth.authorization") {
    const user = await client.notifyLoggedIn(res)
    return { username: user?.username ?? null }
  }
  throw new TelegramError("passwordRejected", String(res?._))
}
