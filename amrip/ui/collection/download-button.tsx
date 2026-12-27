import { Button, HStack, Image, Text } from "scripting"
import { useStrings } from "../i18n"
import type { Paint } from "../shared/paint"
import { PROMINENT_BUTTON } from "../shared/platform"

export function DownloadButton({ count, paint, press }: { count: number; paint: Paint; press: () => void }) {
  const t = useStrings()
  return (
    <Button buttonStyle={PROMINENT_BUTTON} tint={paint.ink} action={press} sensoryFeedback={{ trigger: count, feedback: "selection" }}>
      <HStack spacing={8} padding={{ horizontal: 10 }}>
        <Image systemName="arrow.down" font={17} fontWeight="black" foregroundStyle={paint.background} />
        <Text font={18} fontWeight="black" monospacedDigit foregroundStyle={paint.background}>{t.collection.download(count)}</Text>
      </HStack>
    </Button>
  )
}
