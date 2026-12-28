import {
  Button,
  GeometryReader,
  Rectangle,
  ScrollView,
  ScrollViewReader,
  VStack,
  ZStack,
  useEffect,
  useState,
  type GeometryProxy,
  type ScrollViewProxy,
  type VirtualNode,
} from "scripting"
import { HeroBackdrop } from "../shared/artwork"
import { SPOTIFY_BG } from "../shared/theme"
import type { TrackSelection } from "./selection"
import { DownloadSelectedButton } from "./selection-bar"

const OVERSCROLL_BLEED: number = 320
const SCROLL_DELAY_MS: number = 50

function ScrollToRow({ proxy, row }: { proxy: ScrollViewProxy; row: string }) {
  useEffect(() => {
    const timer = setTimeout((): void => { proxy.scrollTo(row, "center") }, SCROLL_DELAY_MS)
    return (): void => { clearTimeout(timer) }
  }, [row])
  return <VStack frame={{ height: 0 }} />
}

export function HeroPage({
  title,
  imageUrl,
  accentHex,
  heroHeight,
  collapseAt,
  downloadTitle = "下載",
  onDownload,
  onReload,
  selection,
  selectionUnit = "首",
  onDownloadSelected,
  focusRow = null,
  children,
}: {
  title: string
  imageUrl: string
  accentHex: string
  heroHeight: number
  collapseAt: number
  downloadTitle?: string
  onDownload?: () => void
  onReload?: () => Promise<void>
  selection?: TrackSelection
  selectionUnit?: string
  onDownloadSelected?: () => void
  focusRow?: string | null
  children: VirtualNode
}) {
  const [collapsed, setCollapsed] = useState<boolean>(false)
  const selecting: boolean = selection?.active === true

  const trailingButton = (): VirtualNode | undefined => {
    if (selection === undefined) {
      if (!collapsed || onDownload === undefined) return undefined
      return <Button title={downloadTitle} systemImage="arrow.down.circle" labelStyle="iconOnly" action={onDownload} />
    }
    if (selection.active) return <Button key="finish" title="完成" action={selection.finish} />
    return selection.available ? <Button key="begin" title="選取" action={selection.begin} /> : undefined
  }

  return (
    <ZStack
      navigationTitle={collapsed ? title : ""}
      navigationBarTitleDisplayMode="inline"
      toolbarBackgroundVisibility={{ visibility: "hidden", bars: ["navigationBar"] }}
      navigationBarBackButtonHidden={selecting}
      toolbarVisibility={{ visibility: selecting ? "hidden" : "visible", bars: ["tabBar"] }}
      toolbar={{
        topBarLeading: selection !== undefined && selecting ? (
          <Button
            key={selection.allSelected ? "deselect-all" : "select-all"}
            title={selection.allSelected ? "取消全選" : "全選"}
            disabled={!selection.available}
            action={selection.toggleAll}
          />
        ) : undefined,
        topBarTrailing: trailingButton(),
        bottomBar: selection !== undefined && selecting && selection.chosen.length > 0 && onDownloadSelected !== undefined ? (
          <DownloadSelectedButton count={selection.chosen.length} unit={selectionUnit} onPress={onDownloadSelected} />
        ) : undefined,
      }}
    >
      <Rectangle fill={SPOTIFY_BG} ignoresSafeArea={true} />
      <GeometryReader>
        {(proxy: GeometryProxy) => {
          const topInset: number = proxy.safeAreaInsets.top
          return (
            <ZStack alignment="top" frame={{ width: proxy.size.width, height: proxy.size.height, alignment: "top" }}>
              <ScrollView
                scrollEdgeEffectHidden="top"
                scrollIndicator="hidden"
                onScrollGeometryChange={{
                  of: "contentOffset.y",
                  onChanged: (_previous: number, offset: number): void => {
                    const next: boolean = offset + topInset >= collapseAt
                    if (next !== collapsed) setCollapsed(next)
                  },
                }}
                {...(onReload !== undefined ? { refreshable: onReload } : {})}
              >
                <ScrollViewReader>
                  {(scroll: ScrollViewProxy) => (
                    <ZStack alignment="top" frame={{ maxWidth: "infinity", alignment: "top" }}>
                      <ZStack frame={{ width: proxy.size.width, height: 0, alignment: "top" }}>
                        <ZStack offset={{ x: 0, y: -(topInset + OVERSCROLL_BLEED) }}>
                          <HeroBackdrop imageUrl={imageUrl} accentHex={accentHex} height={heroHeight} bleed={OVERSCROLL_BLEED} />
                        </ZStack>
                      </ZStack>
                      {children}
                      {focusRow !== null ? <ScrollToRow proxy={scroll} row={focusRow} /> : null}
                    </ZStack>
                  )}
                </ScrollViewReader>
              </ScrollView>
              <Rectangle
                fill={SPOTIFY_BG}
                frame={{ width: proxy.size.width, height: topInset }}
                offset={{ x: 0, y: -topInset }}
                opacity={collapsed ? 1 : 0}
                allowsHitTesting={false}
              />
            </ZStack>
          )
        }}
      </GeometryReader>
    </ZStack>
  )
}
