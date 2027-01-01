import type { EngineContext } from "./engine-contracts"
import type { TranslationKey } from "./i18n"

/** One line of text from the user. `null` means they cancelled. */
export async function ask(
  ctx: EngineContext,
  titleKey: TranslationKey,
  defaultValue: string,
  obscure: boolean,
  detail?: string,
): Promise<string | null> {
  const result: string | null | undefined = await (globalThis as any).Dialog.prompt({
    title: ctx.t(titleKey),
    message: detail === undefined ? undefined : ctx.t("signin.code.sentTo", { number: detail }),
    defaultValue,
    obscureText: obscure,
    selectAll: true,
  })
  return result === undefined ? null : result
}

/** Yes or no for something that cannot be undone. */
export async function confirm(title: string, message: string, confirmLabel: string): Promise<boolean> {
  return (await (globalThis as any).Dialog.confirm({ title, message, confirmLabel })) === true
}
