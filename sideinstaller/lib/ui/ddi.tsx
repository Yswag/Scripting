import { Button, ProgressView, ScrollView, Text, VStack } from "scripting"
import { t } from "../i18n"
import { Caption, MARGIN, Readout, WideButton, type Palette } from "./design"
import { developerImage, megabytes, useDeveloperImage } from "./ddi-manager"

const NEUTRAL: Palette = { fill: "label", onFill: "systemBackground", text: "label" }

async function deleteFiles(): Promise<void> {
  if (!await Dialog.confirm(t("settings.ddi.deleteConfirm"))) return
  await developerImage.deleteFiles()
}

export function DeveloperImagePage() {
  useDeveloperImage()
  const image = developerImage.state
  const status = image.busy
    ? t("tool.status.ddiDownloading", { percent: Math.round((image.progress ?? 0) * 100) })
    : image.ready ? t("tool.status.ddiReady", { size: megabytes(image.bytes) }) : t("tool.status.ddiMissing")

  return (
    <ScrollView navigationTitle="" navigationBarTitleDisplayMode="inline">
      <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN, bottom: 40 }}>
        <Caption>{t("settings.ddi")}</Caption>
        <Text font={42} fontWeight="bold" kerning={-1.2} lineLimit={1} minScaleFactor={0.6} padding={{ top: 10 }}>
          {t("settings.ddi")}
        </Text>
        <Text font={42} fontWeight="bold" kerning={-1.2} lineLimit={1} minScaleFactor={0.6} foregroundStyle={image.ready ? "tertiaryLabel" : "systemOrange"} padding={{ bottom: 22 }}>
          {status}
        </Text>
        <Readout cells={[
          { label: t("ddi.cell.files"), value: `${image.present} / ${image.total}`, warn: !image.ready },
          { label: t("ddi.cell.size"), value: image.present > 0 ? megabytes(image.bytes) : "—" },
        ]} />
        {image.progress !== null
          ? <ProgressView value={image.progress} total={1} progressViewStyle="linear" padding={{ top: 20 }} />
          : null}
        {image.failure.length > 0
          ? <Text font="footnote" foregroundStyle="systemRed" multilineTextAlignment="leading" padding={{ top: 16 }}>{t("settings.ddi.failed", { message: image.failure })}</Text>
          : null}
        <VStack padding={{ top: 24 }} frame={{ maxWidth: "infinity" }}>
          <WideButton
            title={image.busy ? t("settings.ddi.downloading") : t("settings.ddi.download")}
            palette={NEUTRAL}
            busy={image.busy}
            disabled={image.ready}
            action={() => { void developerImage.download() }}
          />
        </VStack>
        {image.present > 0
          ? (
            <Button action={() => { void deleteFiles() }} buttonStyle="plain" disabled={image.busy}>
              <Text font="body" fontWeight="semibold" foregroundStyle="systemRed" frame={{ maxWidth: "infinity" }} padding={{ vertical: 14 }}>
                {t("settings.ddi.delete")}
              </Text>
            </Button>
          )
          : null}
        <Text font="footnote" foregroundStyle="secondaryLabel" multilineTextAlignment="leading" padding={{ top: 16 }}>
          {t("settings.ddi.note")}
        </Text>
      </VStack>
    </ScrollView>
  )
}
