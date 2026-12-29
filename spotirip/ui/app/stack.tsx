import { Group, NavigationDestination, NavigationStack, useMemo, useObservable, type VirtualNode } from "scripting"
import type { AppController } from "./controller"
import { CollectionScreen, EpisodeScreen } from "../collection"
import { LikedSongsScreen } from "../collection/liked"
import type { TrackFocus } from "../collection/selection"
import { ShowScreen } from "../collection/show"
import { LoginScreen } from "../login"
import { SettingsScreen } from "../settings"
import { PacingScreen } from "../settings/pacing"
import { TemplateScreen } from "../settings/template"
import { PageBar } from "./page-bar"

export type Route =
  | { kind: "playlist"; uri: string; title?: string; subtitle?: string; imageUrl?: string; accentHex?: string }
  | { kind: "album"; uri: string; title?: string; subtitle?: string; imageUrl?: string; accentHex?: string; focus?: TrackFocus }
  | { kind: "artist"; uri: string; title?: string; imageUrl?: string; accentHex?: string }
  | { kind: "episode"; uri: string; title?: string; subtitle?: string; imageUrl?: string }
  | { kind: "show"; uri: string; title?: string; subtitle?: string; imageUrl?: string; accentHex?: string }
  | { kind: "liked"; count?: number }
  | { kind: "settings" }
  | { kind: "template" }
  | { kind: "pacing" }
  | { kind: "login" }

export type OpenRoute = (route: Route) => void

function decodeRoute(key: string): Route {
  try {
    return JSON.parse(key) as Route
  } catch {
    return { kind: "login" }
  }
}

function RoutePage({
  app,
  routeKey,
  open,
  close,
}: {
  app: AppController
  routeKey: string
  open: OpenRoute
  close: () => void
}) {
  const route = useMemo<Route>(() => decodeRoute(routeKey), [routeKey])
  if (route.kind === "login") return <LoginScreen app={app} onComplete={close} />
  if (route.kind === "settings") return <SettingsScreen app={app} open={open} />
  if (route.kind === "template") return <TemplateScreen app={app} />
  if (route.kind === "pacing") return <PacingScreen app={app} />
  if (route.kind === "liked") return <LikedSongsScreen app={app} initialCount={route.count} open={open} />
  if (route.kind === "episode") {
    return (
      <EpisodeScreen
        app={app}
        uri={route.uri}
        previewTitle={route.title}
        previewSubtitle={route.subtitle}
        previewImageUrl={route.imageUrl}
        open={open}
      />
    )
  }
  if (route.kind === "show") {
    return (
      <ShowScreen
        app={app}
        uri={route.uri}
        previewTitle={route.title}
        previewPublisher={route.subtitle}
        previewImageUrl={route.imageUrl}
        previewAccentHex={route.accentHex}
        open={open}
      />
    )
  }
  return (
    <CollectionScreen
      app={app}
      kind={route.kind}
      uri={route.uri}
      previewTitle={route.title}
      previewSubtitle={route.kind === "artist" ? "" : route.subtitle}
      previewImageUrl={route.imageUrl}
      previewAccentHex={route.accentHex}
      focus={route.kind === "album" ? route.focus : undefined}
      open={open}
    />
  )
}

export function RouteStack({ app, root }: { app: AppController; root: (open: OpenRoute) => VirtualNode }) {
  const path = useObservable<string[]>([])
  const open = useMemo<OpenRoute>(() => (route: Route): void => {
    path.setValue([...path.value, JSON.stringify(route)])
  }, [])
  const closeRoute = useMemo<((routeKey: string) => void)>(() => (routeKey: string): void => {
    const current: string[] = path.value
    if (current.length > 0 && current[current.length - 1] === routeKey) {
      path.setValue(current.slice(0, -1))
    }
  }, [])
  return (
    <NavigationStack path={path}>
      <Group
        navigationDestination={
          <NavigationDestination>
            {(routeKey: string) => (
              <PageBar key={routeKey} app={app}>
                <RoutePage
                  key={routeKey}
                  app={app}
                  routeKey={routeKey}
                  open={open}
                  close={() => closeRoute(routeKey)}
                />
              </PageBar>
            )}
          </NavigationDestination>
        }
      >
        <PageBar app={app}>{root(open)}</PageBar>
      </Group>
    </NavigationStack>
  )
}
