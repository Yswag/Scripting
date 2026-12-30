import { t } from "../i18n"
import { engine } from "./engine"

async function reportFailure(): Promise<void> {
  const message: string | null = engine.signInFailure
  if (message !== null) await Dialog.alert({ title: t("settings.account.failedTitle"), message })
}

export async function signInWithAccount(email: string): Promise<void> {
  await engine.useAccount(email)
  await reportFailure()
}

export async function signInWithNewAccount(): Promise<void> {
  await engine.addAccount()
  await reportFailure()
}
