import { Group, VStack, type VirtualNode } from "scripting"
import { useHasBottomBar } from "../shared/bottom-bar"
import { HAS_LIQUID_GLASS } from "../shared/platform"
import type { OpenRoute } from "../shared/route"
import type { AppController } from "./controller"
import { BottomBar } from "./now-playing"

const HEIGHT = 56

export function PageBar({ app, open, children }: { app: AppController; open: OpenRoute; children: VirtualNode }) {
  const shown = useHasBottomBar(app) && !HAS_LIQUID_GLASS
  if (!shown) return <Group>{children}</Group>
  return (
    <Group
      safeAreaInset={{
        bottom: {
          spacing: 0,
          content: (
            <VStack spacing={0} frame={{ maxWidth: "infinity", height: HEIGHT }} background="barMaterial">
              <BottomBar app={app} open={open} />
            </VStack>
          ),
        },
      }}
    >
      {children}
    </Group>
  )
}
