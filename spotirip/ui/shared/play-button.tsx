import { HStack, type VirtualNode } from "scripting"
import type { PlayRequest } from "../../services/playback"
import type { SearchItem } from "../../services/spotify"
import type { AppController } from "../app/controller"
import type { OpenRoute } from "../app/stack"
import { TrackRow, type TrackRowProps } from "./ui"
import { pressPlay, trackPlayRequest, usePlaybackStatus } from "./playback"

export function PlayableTrackRow({
  app,
  open,
  item,
  items,
  ...row
}: Omit<TrackRowProps, "playStatus" | "onPlay"> & {
  app: AppController
  open: OpenRoute
  items: SearchItem[]
}) {
  const status = usePlaybackStatus(app, item.uri)
  const onPlay = (): void => {
    if (!app.state().signedIn) {
      open({ kind: "login" })
      return
    }
    void pressPlay(app, status, trackPlayRequest(items, item.uri))
  }
  return <TrackRow {...row} item={item} onPlay={onPlay} />
}

export function LocalPlayArea({
  app,
  link,
  request,
  title,
  spacing = 10,
  children,
}: {
  app: AppController
  link: string
  request: PlayRequest
  title: string
  spacing?: number
  children: VirtualNode | VirtualNode[]
}) {
  const status = usePlaybackStatus(app, link)
  return (
    <HStack
      spacing={spacing}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      contentShape="rect"
      onTapGesture={() => { void pressPlay(app, status, request) }}
      accessibilityLabel={status === "playing" ? "暫停 " + title : "播放 " + title}
      accessibilityAddTraits={["isButton"]}
    >
      {children}
    </HStack>
  )
}
