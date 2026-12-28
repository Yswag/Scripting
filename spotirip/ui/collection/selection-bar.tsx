import { Button, HStack, Image, Text } from "scripting"
import { HAS_LIQUID_GLASS, SPOTIFY_GREEN } from "../shared/theme"

export function DownloadSelectedButton({ count, unit, onPress }: { count: number; unit: string; onPress: () => void }) {
  return (
    <Button
      buttonStyle={HAS_LIQUID_GLASS ? "glassProminent" : "borderedProminent"}
      tint={SPOTIFY_GREEN}
      sensoryFeedback={{ trigger: count, feedback: "selection" }}
      action={onPress}
    >
      <HStack spacing={8} padding={{ horizontal: 10 }}>
        <Image systemName="arrow.down" font="body" fontWeight="bold" foregroundStyle="#000000" />
        <Text font="body" fontWeight="bold" monospacedDigit foregroundStyle="#000000">
          {"下載 " + String(count) + " " + unit}
        </Text>
      </HStack>
    </Button>
  )
}
