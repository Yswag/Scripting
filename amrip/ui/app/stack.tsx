import { Group, NavigationDestination, NavigationStack, useEffect, useMemo, useObservable, type VirtualNode } from "scripting"
import { ArtistScreen } from "../artist"
import { CollectionScreen } from "../collection"
import { LibraryCategoryScreen } from "../library"
import { SearchGroupScreen } from "../search/group"
import { SettingsScreen } from "../settings"
import { LanguageScreen } from "../settings/language"
import { RegionScreen } from "../settings/region"
import { decodeRoute, encodeRoute, type OpenRoute, type Route } from "../shared/route"
import type { AppController } from "./controller"
import { PageBar } from "./page-bar"

function Page({ app, routeKey, open }: { app: AppController; routeKey: string; open: OpenRoute }) {
  const route = useMemo(() => decodeRoute(routeKey), [routeKey])
  switch (route.kind) {
    case "collection": return <CollectionScreen app={app} target={route.ref} focus={route.focus ?? null} open={open} />
    case "artist": return <ArtistScreen app={app} artist={route.artist} open={open} />
    case "search": return <SearchGroupScreen app={app} term={route.term} group={route.group} open={open} />
    case "library": return <LibraryCategoryScreen app={app} kind={route.category} open={open} />
    case "settings": return <SettingsScreen app={app} open={open} />
    case "region": return <RegionScreen app={app} />
    case "language": return <LanguageScreen app={app} />
  }
}

function isShowing(path: string[], route: Route): boolean {
  const top = path[path.length - 1]
  if (top === undefined || route.kind !== "collection") return false
  const shown = decodeRoute(top)
  return shown.kind === "collection" && shown.ref.id === route.ref.id
}

export function RouteStack({ app, root, register }: {
  app: AppController
  root: (open: OpenRoute) => VirtualNode
  register?: (open: OpenRoute) => void
}) {
  const path = useObservable<string[]>([])
  const open = useMemo<OpenRoute>(() => route => {
    if (isShowing(path.value, route)) return
    path.setValue([...path.value, encodeRoute(route, path.value.length)])
  }, [])
  useEffect(() => register?.(open), [])
  return (
    <NavigationStack path={path}>
      <Group
        navigationDestination={
          <NavigationDestination>
            {(routeKey: string) => <PageBar key={routeKey} app={app} open={open}><Page app={app} routeKey={routeKey} open={open} /></PageBar>}
          </NavigationDestination>
        }
      >
        <PageBar app={app} open={open}>{root(open)}</PageBar>
      </Group>
    </NavigationStack>
  )
}
