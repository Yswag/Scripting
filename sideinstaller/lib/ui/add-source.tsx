import { Button } from "scripting"
import { t } from "../i18n"
import { DIRECTORY_NAME, sourceErrorText, sourceLibrary } from "./source-manager"

async function enterSourceURL(): Promise<void> {
  const input = await Dialog.prompt({
    title: t("sources.addTitle"),
    placeholder: t("sources.addPrompt"),
    keyboardType: "URL",
  })
  if (typeof input !== "string" || input.trim().length === 0) return
  try {
    await sourceLibrary().add(input)
  } catch (error) {
    await Dialog.alert({ title: t("sources.addTitle"), message: sourceErrorText(error) })
  }
}

export function AddSourceItems({ onBrowse }: { onBrowse: () => void }) {
  return (
    <>
      <Button title={DIRECTORY_NAME} systemImage="books.vertical" action={onBrowse} />
      <Button title={t("sources.enterURL")} systemImage="link" action={() => { void enterSourceURL() }} />
    </>
  )
}
