import { Button, List, ProgressView, Section, Text, VStack } from "scripting"
import { t } from "../i18n"
import { developerImage, megabytes, useDeveloperImage } from "./ddi-manager"
import { ValueRow } from "./list-rows"
import { RunBar } from "./run-screen"

async function deleteFiles(): Promise<void> {
  if (!await Dialog.confirm(t("settings.ddi.deleteConfirm"))) return
  await developerImage.deleteFiles()
}

export function DeveloperImagePage() {
  useDeveloperImage()
  const image = developerImage.state
  return (
    <List
      navigationTitle={t("settings.ddi")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
    >
      <Section>
        <ValueRow title={t("ddi.cell.files")} value={`${image.present} / ${image.total}`} warn={!image.ready && !image.busy} />
        <ValueRow title={t("ddi.cell.size")} value={image.present > 0 ? megabytes(image.bytes) : "—"} />
      </Section>
      <Section footer={<Text>{t("settings.ddi.note")}</Text>}>
        {image.busy
          ? (
            <VStack alignment="leading" spacing={10} padding={{ vertical: 4 }}>
              <Text monospacedDigit foregroundStyle="secondaryLabel">
                {t("tool.status.ddiDownloading", { percent: Math.round((image.progress ?? 0) * 100) })}
              </Text>
              <ProgressView value={image.progress ?? 0} total={1} progressViewStyle="linear" tint="systemBlue" />
            </VStack>
          )
          : image.ready
            ? null
            : <Button title={t("settings.ddi.download")} action={() => { void developerImage.download() }} />}
        {image.failure.length > 0
          ? <Text font="subheadline" foregroundStyle="systemRed" multilineTextAlignment="leading">{t("settings.ddi.failed", { message: image.failure })}</Text>
          : null}
        {image.present > 0
          ? <Button title={t("settings.ddi.delete")} role="destructive" action={() => { void deleteFiles() }} disabled={image.busy} />
          : null}
      </Section>
    </List>
  )
}
