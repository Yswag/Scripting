import { Group, VStack, type VirtualNode } from "scripting"
import { useNowPlaying } from "../shared/playback"
import { HAS_LIQUID_GLASS } from "../shared/theme"
import type { AppController } from "./controller"
import { BottomBar } from "./now-playing"

const HEIGHT = 56

function BarSlot({ app }: { app: AppController }) {
  const current = useNowPlaying(app)
  if (current === null || current.track === null) return <VStack spacing={0} frame={{ height: 0 }} />
  if (HAS_LIQUID_GLASS) {
    return (
      <VStack spacing={0} padding={{ horizontal: 12, top: 4, bottom: 6 }} frame={{ maxWidth: "infinity" }}>
        <VStack spacing={0} frame={{ maxWidth: "infinity", height: HEIGHT }} glassEffect="capsule">
          <BottomBar app={app} />
        </VStack>
      </VStack>
    )
  }
  return (
    <VStack spacing={0} frame={{ maxWidth: "infinity", height: HEIGHT }} background="barMaterial">
      <BottomBar app={app} />
    </VStack>
  )
}

export function PageBar({ app, children }: { app: AppController; children: VirtualNode }) {
  return (
    <Group
      safeAreaInset={{
        bottom: {
          spacing: 0,
          content: <BarSlot app={app} />,
        },
      }}
    >
      {children}
    </Group>
  )
}
