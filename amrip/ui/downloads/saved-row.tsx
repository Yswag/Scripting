import { Button, HStack, Image, Rectangle, Spacer, Text, VStack, type Color } from "scripting"
import type { Artwork } from "../../services/catalog"
import type { LibraryTrack } from "../../services/library"
import { useStrings } from "../i18n"
import { Cover } from "../shared/cover"
import { SELECTION } from "../shared/motion"
import { EDGE, paintOf, SCREEN_WIDTH } from "../shared/paint"
import { EXPAND } from "./album"
import { audioText, sizeText, type SavedGroup } from "./saved"
import type { SelectionMark } from "./selection"

const HEIGHT = 76
const TRACK = 52
const PAD = 14
const GAP = 10
const INSET = 6
const MARK = 24
const MARK_TARGET = 52

const MARK_SYMBOLS: Record<SelectionMark, string> = { all: "checkmark.circle.fill", some: "minus.circle.fill", none: "circle" }

export interface SavedCommands {
  share: () => void
  redownload: (() => void) | null
  openAlbum: (() => void) | null
  remove: () => void
}

function useSavedActions({ share, redownload, openAlbum, remove }: SavedCommands, selecting: boolean) {
  const t = useStrings()
  return {
    trailingSwipeActions: {
      allowsFullSwipe: !selecting,
      actions: selecting ? [] : [<Button title={t.downloads.delete} systemImage="trash" tint="systemRed" action={remove} />],
    },
    contextMenu: {
      menuItems: (
        <>
          <Button title={t.downloads.share} systemImage="square.and.arrow.up" action={share} />
          {openAlbum === null ? null : <Button title={t.media.goToAlbum} systemImage="square.stack" action={openAlbum} />}
          {redownload === null ? null : <Button title={t.media.again} systemImage="arrow.clockwise" action={redownload} />}
          <Button title={t.downloads.delete} systemImage="trash" role="destructive" action={remove} />
        </>
      ),
    },
  }
}

function Mark({ mark, height, ink, title, press }: { mark: SelectionMark | null; height: number; ink: Color; title: string; press: () => void }) {
  const shown = mark !== null
  return (
    <HStack
      spacing={0}
      frame={{ width: shown ? MARK_TARGET : 0, height, alignment: "leading" }}
      clipped
      opacity={shown ? 1 : 0}
      allowsHitTesting={shown}
      accessibilityHidden={!shown}
      overlay={
        <Rectangle
          fill="rgba(0,0,0,0.001)"
          contentShape="rect"
          onTapGesture={press}
          accessibilityLabel={title}
          accessibilityAddTraits={mark === "all" ? ["isButton", "isSelected"] : ["isButton"]}
        />
      }
    >
      <Image
        systemName={MARK_SYMBOLS[mark ?? "none"]}
        font={MARK}
        foregroundStyle={ink}
        contentTransition="symbolEffectReplace"
        animation={{ animation: SELECTION, value: mark ?? "none" }}
        frame={{ width: MARK_TARGET, height }}
        accessibilityHidden
      />
    </HStack>
  )
}

export function SavedGroupRow({ group, expanded, note, mark, press, select, commands }: {
  group: SavedGroup
  expanded: boolean
  note: string | null
  mark: SelectionMark | null
  press: () => void
  select: () => void
  commands: SavedCommands
}) {
  const t = useStrings()
  const selecting = mark !== null
  const { background, ink } = paintOf(group.artwork)
  const count = group.tracks.length
  const audio = count === 1 ? group.tracks[0].audio : null
  const subtitle = note ?? group.artist
  return (
    <HStack
      spacing={0}
      frame={{ width: SCREEN_WIDTH, height: HEIGHT }}
      background={background}
      animation={{ animation: SELECTION, value: selecting }}
      listRowInsets={0}
      listRowSeparator="hidden"
      {...useSavedActions(commands, selecting)}
    >
      <HStack spacing={0} contentShape="rect" onTapGesture={press}>
        <Cover artwork={group.artwork} size={HEIGHT} />
        <HStack
          spacing={GAP}
          padding={{ leading: PAD, trailing: selecting ? GAP : PAD }}
          frame={{ width: SCREEN_WIDTH - HEIGHT - (selecting ? MARK_TARGET : 0), height: HEIGHT }}
        >
          <VStack alignment="leading" spacing={2}>
            <Text font="headline" fontWeight="bold" lineLimit={1} foregroundStyle={ink}>{group.title}</Text>
            {subtitle === null ? null : <Text font="subheadline" fontWeight="medium" lineLimit={1} foregroundStyle={ink}>{subtitle}</Text>}
          </VStack>
          <Spacer minLength={8} />
          <VStack alignment="trailing" spacing={2}>
            {count === 1 ? null : <Text font="headline" fontWeight="bold" monospacedDigit fixedSize foregroundStyle={ink}>{t.collection.songs(count)}</Text>}
            {audio === null ? null : <Text font="footnote" fontWeight="medium" monospacedDigit fixedSize foregroundStyle={ink}>{audioText(audio)}</Text>}
            <Text font="subheadline" fontWeight="medium" monospacedDigit fixedSize foregroundStyle={ink}>{sizeText(group.size)}</Text>
          </VStack>
          {count === 1 ? null : (
            <Image
              systemName="chevron.down"
              font={12}
              fontWeight="bold"
              foregroundStyle={ink}
              opacity={0.6}
              rotationEffect={expanded ? 180 : 0}
              animation={{ animation: EXPAND, value: expanded }}
              accessibilityLabel={expanded ? t.common.collapse : t.common.expand}
            />
          )}
        </HStack>
      </HStack>
      <Mark mark={mark} height={HEIGHT} ink={ink} title={group.title} press={select} />
    </HStack>
  )
}

export function SavedTrackRow({ track, artwork, note, mark, press, commands }: {
  track: LibraryTrack
  artwork: Artwork | null
  note: string | null
  mark: SelectionMark | null
  press: () => void
  commands: SavedCommands
}) {
  const selecting = mark !== null
  const { background, ink } = paintOf(artwork)
  const subtitle = note ?? (track.artist === track.album?.artist ? null : track.artist)
  return (
    <HStack
      spacing={0}
      frame={{ minWidth: SCREEN_WIDTH, maxWidth: SCREEN_WIDTH, minHeight: TRACK }}
      background={background}
      animation={{ animation: SELECTION, value: selecting }}
      listRowInsets={0}
      listRowSeparator="hidden"
      {...useSavedActions(commands, selecting)}
    >
      <HStack
        spacing={GAP}
        padding={{ leading: EDGE, trailing: selecting ? GAP : EDGE, vertical: INSET }}
        frame={{ width: SCREEN_WIDTH - (selecting ? MARK_TARGET : 0), minHeight: TRACK }}
        contentShape="rect"
        onTapGesture={press}
      >
        <VStack alignment="leading" spacing={1}>
          <Text font="body" fontWeight="semibold" lineLimit={1} foregroundStyle={ink}>{track.title}</Text>
          {subtitle === null ? null : <Text font="footnote" fontWeight="medium" lineLimit={1} foregroundStyle={ink}>{subtitle}</Text>}
        </VStack>
        <Spacer minLength={8} />
        <VStack alignment="trailing" spacing={1}>
          {track.audio === null ? null : <Text font="footnote" fontWeight="medium" monospacedDigit fixedSize foregroundStyle={ink}>{audioText(track.audio)}</Text>}
          <Text font="subheadline" monospacedDigit fixedSize foregroundStyle={ink}>{sizeText(track.size)}</Text>
        </VStack>
      </HStack>
      <Mark mark={mark} height={TRACK} ink={ink} title={track.title} press={press} />
    </HStack>
  )
}
