import { Button, HStack, Image, Menu, Spacer, Text, VStack } from "scripting"
import { t } from "../i18n"
import { AddSourceItems } from "./add-source"
import { glassSurface } from "./glass"
import { useRunView } from "./run-presenter"
import { RunBar } from "./run-screen"

const SIZE = 50
const EDGE = 18
const BAR_ANIM = Animation.spring({ duration: 0.36, bounce: 0.08 })

export function Dock({ hasApps, onSearch, onBrowse }: {
  hasApps: boolean
  onSearch: () => void
  onBrowse: () => void
}) {
  const minimized = useRunView() === "minimized"
  return (
    <VStack spacing={0} animation={{ animation: BAR_ANIM, value: minimized }}>
      <RunBar />
      <VStack padding={{ horizontal: EDGE, bottom: 8 }}>
        {hasApps
          ? (
            <Button action={onSearch} buttonStyle="plain" frame={{ maxWidth: "infinity" }}>
              <HStack
                spacing={9}
                padding={{ horizontal: 16 }}
                frame={{ maxWidth: "infinity", minHeight: SIZE, maxHeight: SIZE }}
                contentShape="capsule"
                {...glassSurface("capsule", { interactive: true })}
              >
                <Image systemName="magnifyingglass" font="body" fontWeight="medium" foregroundStyle="secondaryLabel" />
                <Text font="body" foregroundStyle="secondaryLabel">{t("sources.search")}</Text>
                <Spacer />
              </HStack>
            </Button>
          )
          : (
            <Menu
              label={
                <HStack
                  spacing={8}
                  frame={{ maxWidth: "infinity", minHeight: SIZE, maxHeight: SIZE }}
                  contentShape="capsule"
                  {...glassSurface("capsule", { interactive: true })}
                >
                  <Image systemName="plus" font="body" fontWeight="medium" foregroundStyle="label" />
                  <Text font="headline" foregroundStyle="label">{t("sources.add")}</Text>
                </HStack>
              }
            >
              <AddSourceItems onBrowse={onBrowse} />
            </Menu>
          )}
      </VStack>
    </VStack>
  )
}
