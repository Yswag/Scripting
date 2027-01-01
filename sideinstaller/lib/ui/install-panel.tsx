import {
  Button, Circle, HStack, Image, Menu, ProgressView, RoundedRectangle, Spacer, Text, VStack, ZStack,
  useEffect, useObservable, useRef, type Color, type VirtualNode,
} from "scripting"
import { t } from "../i18n"
import type { SourceApp, SourceVersion } from "../sources"
import { AppIcon, Hairline, megabytes, shortDate, squircle, usePalette } from "./design"
import { useTargetDeviceName } from "./device-link"
import { engine, useLiveTick } from "./engine"
import { GlassButton } from "./glass"
import { InstallOptions } from "./install-options"
import { ipaImporter, useIpaImporter, type IpaDownload } from "./ipa-importer"
import { runPresenter, type InstallDraft } from "./run-presenter"
import { targetOf } from "./source-manager"

const HEADER_ICON = 56
const MAX_MENU_VERSIONS = 30

export interface HeaderBadge {
  symbol: string
  tone: Color
}

export function ArchiveIcon({ size = HEADER_ICON, muted = false }: { size?: number, muted?: boolean }) {
  return (
    <ZStack frame={{ width: size, height: size }} clipShape={squircle(size)} saturation={muted ? 0 : 1}>
      <RoundedRectangle cornerRadius={size * 0.225} style="continuous" fill="secondarySystemFill" />
      <Image systemName="doc.zipper" font={size * 0.44} foregroundStyle="secondaryLabel" />
    </ZStack>
  )
}

function StatusBadge({ status }: { status: HeaderBadge }) {
  const pulse = useObservable(false)
  useEffect(() => { pulse.setValue(true) }, [])
  return (
    <ZStack
      frame={{ width: 22, height: 22 }}
      background={<Circle fill={status.tone} />}
      overlay={<Circle stroke={{ shapeStyle: "systemBackground", strokeStyle: { lineWidth: 2 } }} />}
      offset={{ x: 22, y: 22 }}
    >
      <Image
        systemName={status.symbol}
        font={10}
        fontWeight="bold"
        foregroundStyle="white"
        symbolEffect={{ effect: "bounce", value: pulse.value === true }}
      />
    </ZStack>
  )
}

export function CardHeader({
  title,
  subtitle,
  subtitleColor = "secondaryLabel",
  iconURL,
  iconFile,
  archive = false,
  muted = false,
  statusBadge,
  trailing,
}: {
  title: string
  subtitle: string
  subtitleColor?: Color
  iconURL?: string
  iconFile?: string | null
  archive?: boolean
  muted?: boolean
  statusBadge?: HeaderBadge
  trailing?: { symbol: string, label: string, action: () => void }
}) {
  return (
    <HStack spacing={14} alignment="center">
      <ZStack frame={{ width: HEADER_ICON, height: HEADER_ICON }}>
        {archive && iconURL === undefined && (iconFile === undefined || iconFile === null)
          ? <ArchiveIcon size={HEADER_ICON} muted={muted} />
          : <AppIcon url={iconURL} file={iconFile} name={title} size={HEADER_ICON} saturation={muted ? 0 : 1} />}
        {statusBadge !== undefined ? <StatusBadge status={statusBadge} /> : null}
      </ZStack>
      <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="title3" fontWeight="bold" foregroundStyle="label" lineLimit={1}>{title}</Text>
        <Text font="subheadline" monospacedDigit foregroundStyle={subtitleColor} lineLimit={1} truncationMode="middle">
          {subtitle}
        </Text>
      </VStack>
      {trailing !== undefined
        ? (
          <Button action={trailing.action} buttonStyle="plain" accessibilityLabel={trailing.label}>
            <ZStack frame={{ width: 32, height: 32 }} contentShape="circle" background={<Circle fill="tertiarySystemFill" />}>
              <Image systemName={trailing.symbol} font="caption" fontWeight="bold" foregroundStyle="secondaryLabel" />
            </ZStack>
          </Button>
        )
        : null}
    </HStack>
  )
}

export function OptionsBox({ children }: { children: VirtualNode }) {
  return (
    <VStack
      spacing={0}
      padding={{ horizontal: 16, vertical: 2 }}
      frame={{ maxWidth: "infinity" }}
      background={<RoundedRectangle cornerRadius={18} style="continuous" fill="tertiarySystemFill" />}
    >
      {children}
    </VStack>
  )
}

function sameVersion(a: SourceVersion, b: SourceVersion): boolean {
  return a.downloadURL === b.downloadURL && a.version === b.version && a.date === b.date
}

function versionChoices(versions: SourceVersion[], selected: SourceVersion): SourceVersion[] {
  const head = versions.slice(0, MAX_MENU_VERSIONS)
  if (head.some(item => sameVersion(item, selected))) return head
  return [selected, ...head.slice(0, MAX_MENU_VERSIONS - 1)]
}

function duplicateVersionNames(versions: SourceVersion[]): Set<string> {
  const seen = new Set<string>()
  const shared = new Set<string>()
  for (const item of versions) {
    if (seen.has(item.version)) shared.add(item.version)
    seen.add(item.version)
  }
  return shared
}

function choiceLabel(version: SourceVersion, shared: Set<string>): string {
  if (!shared.has(version.version)) return version.version
  const suffix = [
    version.date !== undefined ? shortDate(version.date) : null,
    version.size !== undefined ? megabytes(version.size) : null,
  ].filter((part): part is string => part !== null).join(" · ")
  return suffix.length > 0 ? `${version.version} (${suffix})` : version.version
}

function VersionRow({ versions, selected, locked, onPick }: {
  versions: SourceVersion[]
  selected: SourceVersion
  locked: boolean
  onPick: (version: SourceVersion) => void
}) {
  const choices = versionChoices(versions, selected)
  const shared = duplicateVersionNames(choices)
  return (
    <HStack spacing={12} padding={{ vertical: 12 }}>
      <Text font="subheadline" foregroundStyle="label">{t("detail.version")}</Text>
      <Spacer />
      <Menu
        disabled={locked}
        label={
          <HStack spacing={5}>
            <Text font="subheadline" fontWeight="medium" monospacedDigit foregroundStyle="secondaryLabel" lineLimit={1}>
              {selected.version}
            </Text>
            <Image systemName="chevron.up.chevron.down" font="caption2" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
          </HStack>
        }
      >
        {choices.map((item, index) => (
          <Button
            key={`${item.version}|${item.downloadURL}|${index}`}
            title={choiceLabel(item, shared)}
            systemImage={sameVersion(item, selected) ? "checkmark" : undefined}
            action={() => onPick(item)}
          />
        ))}
      </Menu>
    </HStack>
  )
}

function versionDetail(version: SourceVersion): string {
  return [
    version.version,
    version.size !== undefined ? megabytes(version.size) : null,
    version.date !== undefined ? shortDate(version.date) : null,
  ].filter((part): part is string => part !== null).join(" · ")
}

export function SourceDraftBody({ draft }: { draft: InstallDraft }) {
  useLiveTick()
  const device = useTargetDeviceName()
  const palette = usePalette(draft.app.tint)
  const picked = useObservable<SourceVersion>(() => draft.initial)
  const chosen = picked.value ?? draft.initial
  const multiple = draft.app.versions.length > 1
  const locked: boolean = engine.inRun || engine.accountBusy || engine.installBlocked
  const accent: Color = palette.fill === "label" ? "systemBlue" : palette.fill
  const ink: Color = palette.fill === "label" ? "white" : palette.onFill

  return (
    <VStack spacing={18} frame={{ maxWidth: "infinity" }}>
      <CardHeader
        title={draft.app.name}
        subtitle={versionDetail(chosen)}
        iconURL={draft.app.iconURL}
        trailing={{ symbol: "xmark", label: t("button.close"), action: () => runPresenter.close() }}
      />
      <OptionsBox>
        <VStack spacing={0}>
          {multiple
            ? (
              <VStack spacing={0}>
                <VersionRow
                  versions={draft.app.versions}
                  selected={chosen}
                  locked={locked}
                  onPick={version => picked.setValue(version)}
                />
                <Hairline />
              </VStack>
            )
            : null}
          <InstallOptions locked={locked} />
        </VStack>
      </OptionsBox>
      <GlassButton
        title={t("install.toDevice", { device })}
        prominent
        solid
        wide
        accent={accent}
        ink={ink}
        locked={locked}
        action={() => runPresenter.install(targetOf(draft.app, chosen))}
      />
    </VStack>
  )
}

function DownloadingBody({ download }: { download: IpaDownload }) {
  const { fraction, bytes, host } = download
  return (
    <VStack spacing={18} frame={{ maxWidth: "infinity" }}>
      <CardHeader
        title={host}
        subtitle={fraction === null ? megabytes(bytes) : `${Math.floor(fraction * 100)}%`}
        archive
        trailing={{ symbol: "xmark", label: t("button.cancel"), action: () => ipaImporter.cancelDownload() }}
      />
      <VStack
        spacing={10}
        padding={16}
        frame={{ maxWidth: "infinity" }}
        background={<RoundedRectangle cornerRadius={18} style="continuous" fill="tertiarySystemFill" />}
      >
        {fraction === null
          ? <ProgressView progressViewStyle="linear" tint="systemBlue" />
          : <ProgressView value={fraction} total={1} progressViewStyle="linear" tint="systemBlue" />}
      </VStack>
      <GlassButton title={t("button.cancel")} solid wide action={() => ipaImporter.cancelDownload()} />
    </VStack>
  )
}

const FADE = Transition.opacity()

async function installImported(): Promise<void> {
  if (!await ipaImporter.handOver()) return
  runPresenter.start()
  ipaImporter.closePanel()
}

export function ImportBody({ active = true }: { active?: boolean }) {
  useLiveTick()
  useIpaImporter()
  const device = useTargetDeviceName()
  const locked: boolean = engine.inRun || engine.accountBusy || engine.installBlocked
  const snapshot = useRef({
    ready: ipaImporter.ready,
    download: ipaImporter.download,
    failure: ipaImporter.failure,
  })
  if (active) {
    snapshot.current = {
      ready: ipaImporter.ready,
      download: ipaImporter.download,
      failure: ipaImporter.failure,
    }
  }
  const { ready, download, failure } = snapshot.current

  if (download !== null) {
    return (
      <VStack key="import-dl" spacing={0} transition={FADE}>
        <DownloadingBody download={download} />
      </VStack>
    )
  }
  if (failure !== null) {
    return (
      <VStack key="import-err" spacing={18} frame={{ maxWidth: "infinity" }} transition={FADE}>
        <CardHeader
          title={t("install.import")}
          subtitle={t("state.failed")}
          subtitleColor="systemRed"
          archive
          muted
          statusBadge={{ symbol: "exclamationmark", tone: "systemRed" }}
          trailing={{ symbol: "xmark", label: t("button.close"), action: () => ipaImporter.closePanel() }}
        />
        <HStack
          alignment="top"
          spacing={10}
          padding={14}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
          background={<RoundedRectangle cornerRadius={18} style="continuous" fill="rgba(255,59,48,0.14)" />}
        >
          <Image systemName="exclamationmark.triangle.fill" font="subheadline" foregroundStyle="systemRed" padding={{ top: 1 }} />
          <Text font="subheadline" foregroundStyle="label" multilineTextAlignment="leading">{failure}</Text>
        </HStack>
        <GlassButton title={t("button.close")} solid wide action={() => ipaImporter.closePanel()} />
      </VStack>
    )
  }
  if (ready === null) {
    return (
      <VStack key="import-loading" padding={{ vertical: 24 }} frame={{ maxWidth: "infinity" }} transition={FADE}>
        <ProgressView />
      </VStack>
    )
  }
  return (
    <VStack key="import-ready" spacing={18} frame={{ maxWidth: "infinity" }} transition={FADE}>
      <CardHeader
        title={ready.name}
        subtitle={megabytes(ready.bytes)}
        iconFile={ready.icon}
        archive={ready.icon === null}
        trailing={{ symbol: "xmark", label: t("button.close"), action: () => ipaImporter.closePanel() }}
      />
      <OptionsBox>
        <InstallOptions locked={locked} />
      </OptionsBox>
      <GlassButton
        title={t("install.toDevice", { device })}
        prominent
        solid
        wide
        accent="systemBlue"
        ink="white"
        locked={locked}
        action={() => { void installImported() }}
      />
    </VStack>
  )
}
