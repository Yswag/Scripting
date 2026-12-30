import { Button, Image, Menu, RoundedRectangle, ZStack } from "scripting"
import { t } from "../i18n"
import { AppIcon, WideButton, megabytes, squircle, usePalette } from "./design"
import { ipaImporter, useIpaImporter, type IpaDownload } from "./ipa-importer"
import { PLATE_ICON, Plate, PlateCornerLabel } from "./plate"

function ImportArtwork() {
  return (
    <ZStack frame={{ width: PLATE_ICON, height: PLATE_ICON }} clipShape={squircle(PLATE_ICON)}>
      <RoundedRectangle cornerRadius={PLATE_ICON * 0.225} style="continuous" fill="secondarySystemFill" />
      <Image systemName="doc.zipper" font={PLATE_ICON * 0.4} fontWeight="regular" foregroundStyle="secondaryLabel" />
    </ZStack>
  )
}

function ImportCorner({ disabled }: { disabled: boolean }) {
  useIpaImporter()
  if (ipaImporter.download !== null) {
    return (
      <Button action={() => ipaImporter.cancelDownload()} buttonStyle="plain">
        <PlateCornerLabel title={t("button.cancel")} strong />
      </Button>
    )
  }
  if (ipaImporter.ready === null) {
    return (
      <Button action={() => { void ipaImporter.enterAddress() }} buttonStyle="plain" disabled={disabled}>
        <PlateCornerLabel title={t("sources.enterURL")} systemImage="link" />
      </Button>
    )
  }
  return (
    <Menu disabled={disabled} label={<PlateCornerLabel title={t("home.import.replace")} systemImage="chevron.down" />}>
      <Button title={t("home.import.choose")} systemImage="folder" action={() => { void ipaImporter.pickFile() }} />
      <Button title={t("sources.enterURL")} systemImage="link" action={() => { void ipaImporter.enterAddress() }} />
    </Menu>
  )
}

function downloadTitle({ fraction, bytes }: IpaDownload): string {
  const progress: string = fraction === null ? megabytes(bytes) : `${Math.floor(fraction * 100)}%`
  return t("home.import.downloading", { progress })
}

export function ImportPlate({ disabled, onRun }: { disabled: boolean, onRun: () => void }) {
  useIpaImporter()
  const palette = usePalette(undefined)
  const { ready, download } = ipaImporter

  const act = (): void => {
    if (ready === null) void ipaImporter.pickFile()
    else if (ipaImporter.handOver()) onRun()
  }

  return (
    <Plate
      palette={null}
      artwork={download === null && ready !== null && ready.icon !== null
        ? <AppIcon file={ready.icon} name={ready.name} size={PLATE_ICON} />
        : <ImportArtwork />}
      corner={<ImportCorner disabled={disabled} />}
      name={t("install.import")}
      note={download?.host ?? ready?.name ?? t("home.plate.import")}
      button={download !== null
        ? <WideButton title={downloadTitle(download)} palette={palette} busy action={() => {}} />
        : <WideButton title={ready !== null ? t("detail.install") : t("home.import.choose")} palette={palette} disabled={disabled} action={act} />}
    />
  )
}
