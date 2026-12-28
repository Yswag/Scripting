import { useEffect, useState } from "scripting"
import { fetchTrack, parseSpotifyUri, splitSpotifyLink, spotifyUri } from "../../services/spotify"
import type { SpotifySession, TrackInfo } from "../../services/spotify"
import { errorText, type AppController } from "../app/controller"
import type { OpenRoute, Route } from "../app/stack"

export type LinkKind = "track" | "episode" | "album" | "artist" | "playlist" | "show"

export interface LinkTarget {
  kind: LinkKind
  uri: string
}

export interface LinkJump {
  active: boolean
  error: string
}

const LINK_PREFIX: RegExp = /^(?:spotify:|(?:https?:\/\/)?[a-z]+\.spotify\.com\/)/i
const COMPLETE_ID: RegExp = /^[0-9A-Za-z]{22}$/
const LINK_KINDS: LinkKind[] = ["track", "episode", "album", "artist", "playlist", "show"]

export function linkTargetOf(text: string): LinkTarget | null {
  const link: string = text.trim()
  if (!LINK_PREFIX.test(link) || /\s/.test(link)) return null
  const parsed = splitSpotifyLink(link)
  const id: string = parsed.id.replace(/\/+$/, "")
  const kind: LinkKind | undefined = LINK_KINDS.find((entry: LinkKind): boolean => entry === parsed.kind)
  if (kind === undefined || !COMPLETE_ID.test(id)) return null
  const uri: string = "spotify:" + kind + ":" + id
  return parseSpotifyUri(uri) !== null ? { kind, uri } : null
}

function albumRouteOf(track: TrackInfo, uri: string): Route {
  const album = track.album
  if (album === null || album.gid.length !== 16) throw new Error("找不到這首歌的專輯")
  return {
    kind: "album",
    uri: spotifyUri("album", album.gid),
    title: album.name,
    subtitle: album.artists.map((artist): string => artist.name).join(", "),
    focus: { uri, name: track.name, number: track.number },
  }
}

export async function routeOfLink(openSession: () => Promise<SpotifySession>, target: LinkTarget): Promise<Route> {
  if (target.kind !== "track") return { kind: target.kind, uri: target.uri }
  return albumRouteOf(await fetchTrack(await openSession(), target.uri), target.uri)
}

export function useLinkJump(app: AppController, open: OpenRoute, text: string, clear: () => void): LinkJump {
  const target: LinkTarget | null = linkTargetOf(text)
  const uri: string = target?.uri ?? ""
  const [failure, setFailure] = useState<{ uri: string; message: string } | null>(null)

  useEffect(() => {
    setFailure(null)
    if (target === null) return
    let cancelled = false
    void routeOfLink(app.session, target)
      .then((route: Route): void => {
        if (cancelled) return
        clear()
        open(route)
      })
      .catch((error: unknown): void => {
        if (!cancelled) setFailure({ uri: target.uri, message: errorText(error) })
      })
    return (): void => { cancelled = true }
  }, [uri])

  return { active: target !== null, error: failure !== null && failure.uri === uri ? failure.message : "" }
}
