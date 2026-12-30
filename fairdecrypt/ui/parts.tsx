import { Button, Capsule, Circle, HStack, Image, ProgressView, Rectangle, Spacer, Text, VStack, ZStack, useEffect, useState, type Color } from "scripting"
import { AccentWash, accentColor, paletteFor } from "./accent"
import { t } from "./i18n"
import { loadImage } from "./images"
import { cachedMeta, loadMeta, platformLabel, type IpaFile, type IpaMeta } from "./store"
import { ActionButton, BRAND, Badge, GLASS } from "./theme"

export const CLEAR_ROW = <Rectangle fill="clear" />

export const ROW_INSETS = { top: 10, leading: 14, bottom: 10, trailing: 16 }

export function nextFrame(): Promise<void> {
  return new Promise<void>(resolve => setTimeout(resolve, 16))
}

export function useMeta(file: IpaFile): IpaMeta | null {
  const key = `${file.path}|${file.bytes}|${file.modified}`
  const [loaded, setLoaded] = useState<{ key: string; meta: IpaMeta | null }>(() => ({ key, meta: cachedMeta(file) }))
  const meta = loaded.key === key ? loaded.meta : cachedMeta(file)
  useEffect(() => {
    let alive = true
    if (meta === null) void loadMeta(file).then(next => alive && setLoaded({ key, meta: next }))
    return () => {
      alive = false
    }
  }, [key])
  return meta
}

export function deleteSwipe(action: () => void) {
  return {
    allowsFullSwipe: false,
    actions: [<Button key="delete" title={t("common.delete")} systemImage="trash" tint="systemRed" action={action} />],
  }
}

export function rowTint(meta: IpaMeta | null): Color {
  return accentColor(paletteFor(meta?.iconPath ?? null), BRAND)
}

export function EncryptionBadge({ encrypted, decrypted, patched }: { encrypted: boolean | null; decrypted: boolean; patched?: boolean }) {
  if (patched) return <Badge tone="accent" systemImage="wrench.and.screwdriver.fill" text={t("state.patched")} />
  if (encrypted === null) return null
  if (decrypted) return <Badge tone="accent" systemImage="checkmark.seal.fill" text={t("state.decrypted")} />
  return encrypted ? (
    <Badge tone="warning" systemImage="lock.fill" text={t("state.encrypted")} />
  ) : (
    <Badge tone="success" systemImage="lock.open.fill" text={t("state.plain")} />
  )
}

function IconBadge({ label, size }: { label: string; size: number }) {
  const font = Math.max(8, Math.round(size * 0.1))
  return (
    <HStack
      spacing={0}
      padding={{ horizontal: Math.max(5, Math.round(font * 0.55)), vertical: Math.max(2, Math.round(font * 0.22)) }}
      background={<Capsule fill="label" />}
      overlay={<Capsule stroke={{ shapeStyle: "systemBackground", strokeStyle: { lineWidth: Math.max(2, size * 0.022) } }} />}
      offset={{ x: 0, y: Math.round(font * 0.85) }}
      fixedSize
    >
      <Text
        font={font}
        fontDesign="monospaced"
        fontWeight="heavy"
        kerning={font * 0.05}
        foregroundStyle="systemBackground"
        lineLimit={1}
      >
        {label}
      </Text>
    </HStack>
  )
}

export function AppIcon({ path, size, tag }: { path: string | null; size: number; tag?: string }) {
  const shape = { type: "rect", cornerRadius: size * 0.225, style: "continuous" } as const
  const image = path ? loadImage(path) : null
  const icon = (
    <VStack frame={{ width: size, height: size }} clipShape={shape}>
      {image ? (
        <Image image={image} resizable frame={{ width: size, height: size }} />
      ) : (
        <VStack frame={{ width: size, height: size }} background="tertiarySystemFill">
          <Image
            systemName="app.dashed"
            resizable
            aspectRatio={{ contentMode: "fit" }}
            frame={{ width: size * 0.42, height: size * 0.42 }}
            foregroundStyle="tertiaryLabel"
          />
        </VStack>
      )}
    </VStack>
  )
  return (
    <ZStack frame={{ width: size, height: size }} alignment="bottom">
      {icon}
      {tag ? <IconBadge label={tag} size={size} /> : null}
    </ZStack>
  )
}

export function RowSurface({ iconPath }: { iconPath: string | null }) {
  return (
    <ZStack>
      <Rectangle fill={GLASS ? "regularMaterial" : "thinMaterial"} />
      <AccentWash colors={paletteFor(iconPath)} />
    </ZStack>
  )
}

export function IpaCard({ file, meta, subtitle, note, trailing }: {
  file: IpaFile
  meta: IpaMeta | null
  subtitle: string
  note?: string
  trailing: JSX.Element | null
}) {
  return (
    <HStack spacing={14} padding={{ vertical: 6 }} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
      <VStack shadow={{ color: "rgba(0,0,0,0.18)", radius: 8, y: 4 }}>
        <AppIcon path={meta?.iconPath ?? null} size={58} tag={platformLabel(meta)} />
      </VStack>
      <VStack alignment="leading" spacing={4}>
        <Text font="headline" foregroundStyle="label" lineLimit={1}>
          {meta?.name ?? file.fileName.replace(/\.ipa$/i, "")}
        </Text>
        <Text font="footnote" foregroundStyle="secondaryLabel" lineLimit={1} monospacedDigit>
          {subtitle}
        </Text>
        {note ? (
          <Text font="caption" foregroundStyle="tertiaryLabel" lineLimit={1} truncationMode="middle">
            {note}
          </Text>
        ) : null}
      </VStack>
      <Spacer minLength={8} />
      {meta === null ? <ProgressView controlSize="small" /> : trailing}
    </HStack>
  )
}

export function RoundGlyph({ systemName, tint }: { systemName: string; tint: Color }) {
  return (
    <ZStack frame={{ width: 36, height: 36 }}>
      <Circle fill={tint} opacity={0.16} />
      <Image systemName={systemName} font="subheadline" fontWeight="semibold" foregroundStyle={tint} />
    </ZStack>
  )
}

export function EmptyState({ systemName, title, actionTitle, action }: {
  systemName: string
  title: string
  actionTitle?: string
  action?: () => void
}) {
  return (
    <VStack
      spacing={20}
      padding={{ top: 96, bottom: 24 }}
      frame={{ maxWidth: "infinity" }}
      listRowBackground={CLEAR_ROW}
      listRowSeparator="hidden"
    >
      <ZStack
        frame={{ width: 112, height: 112 }}
        background={GLASS ? undefined : { style: "thinMaterial", shape: "circle" }}
        glassEffect={GLASS ? { glass: UIGlass.regular(), shape: "circle" } : undefined}
      >
        <Image
          systemName={systemName}
          resizable
          aspectRatio={{ contentMode: "fit" }}
          frame={{ width: 46, height: 46 }}
          foregroundStyle={BRAND}
          symbolRenderingMode="hierarchical"
        />
      </ZStack>
      <Text font="title3" fontWeight="semibold" foregroundStyle="label">
        {title}
      </Text>
      {actionTitle && action ? (
        <VStack frame={{ width: 220 }}>
          <ActionButton title={actionTitle} systemImage="plus" fill={BRAND} foreground="white" action={action} />
        </VStack>
      ) : null}
    </VStack>
  )
}
