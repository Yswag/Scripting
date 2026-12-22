import type { PipDriver, PipEvents } from "./types"

const POSSIBLE_WAIT_MS: number = 1500
const POLL_MS: number = 100

async function waitUntilPossible(ctrl: VideoPlaybackController): Promise<void> {
  const deadline: number = Date.now() + POSSIBLE_WAIT_MS
  while (!ctrl.getPictureInPictureState().possible && Date.now() < deadline) {
    await new Promise<void>((resolve: () => void): void => {
      setTimeout(resolve, POLL_MS)
    })
  }
  if (!ctrl.getPictureInPictureState().possible) throw new Error("目前無法開啟")
}

export function createNativePip(ctrl: VideoPlaybackController, events: PipEvents): PipDriver {
  let starting: boolean = false
  const subscriptions: (() => void)[] = [
    ctrl.on("pictureInPicture", (state: VideoPictureInPictureState): void => events.onActive(state.active)),
    ctrl.on("pictureInPictureRestoreRequested", (): void => events.onRestoreRequested()),
    ctrl.on("pictureInPictureError", (error: { message: string }): void => {
      if (!starting) events.onError(error.message)
    }),
  ]
  return {
    startsAutomatically: false,
    refresh: async (): Promise<void> => events.onAvailable(ctrl.getPictureInPictureState().supported),
    start: async (): Promise<void> => {
      starting = true
      try {
        await waitUntilPossible(ctrl)
        await ctrl.startPictureInPicture()
      } finally {
        starting = false
      }
    },
    stop: (): void => ctrl.stopPictureInPicture(),
    dispose: (): void => {
      for (const unsubscribe of subscriptions) unsubscribe()
      if (ctrl.getPictureInPictureState().active) ctrl.stopPictureInPicture()
    },
  }
}
