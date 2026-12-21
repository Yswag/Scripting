import { HStack, ZStack, Text, Spacer, Button, Image, RoundedRectangle, Circle } from "scripting"
import { usePalette, fonts, layout } from "../theme"
import { t } from "../i18n"

export function Header({ onSettings }: { onSettings?: () => void }) {
  const p = usePalette()
  const s = t()
  return (
    <HStack spacing={12} frame={{ height: 44 }} padding={{ horizontal: layout.margin }}>
      <ZStack frame={{ width: 28, height: 28 }} accessibilityHidden={true}>
        <RoundedRectangle cornerRadius={4} fill={p.ink} frame={{ width: 28, height: 28 }} />
        <RoundedRectangle cornerRadius={2.5} fill={p.paper} frame={{ width: 24, height: 24 }} />
        <Circle fill={p.vermilion} frame={{ width: 6, height: 6 }} />
      </ZStack>
      <Text font={fonts.ping(15, "Semibold")} foregroundStyle={p.ink}>{s.appName}</Text>
      <Spacer />
      {onSettings ? (
        <Button action={onSettings} buttonStyle="plain" accessibilityLabel={s.header.settings}>
          <Image systemName="slider.horizontal.3" foregroundStyle={p.ink} frame={{ width: 44, height: 44 }} />
        </Button>
      ) : null}
    </HStack>
  )
}
