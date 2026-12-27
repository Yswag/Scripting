import { Tab, TabView, useMemo, useObservable } from "scripting"
import { BrowseScreen } from "../browse"
import { DownloadsScreen } from "../downloads"
import { strings, useLanguage } from "../i18n"
import { LibraryScreen } from "../library"
import { SearchScreen } from "../search"
import { useHasBottomBar } from "../shared/bottom-bar"
import { HAS_LIQUID_GLASS, SEARCH_TAB_ACTIVATION } from "../shared/platform"
import type { OpenRoute } from "../shared/route"
import type { AppController } from "./controller"
import { BottomBar } from "./now-playing"
import { RouteStack } from "./stack"

const TABS = { browse: 0, library: 1, downloads: 2, search: 3 }

export function MainTabs({ app, unfinished, region, exit }: { app: AppController; unfinished: number; region: string | null; exit: () => void }) {
  const language = useLanguage()
  const t = strings().tabs
  const content = `${region}-${language}`
  const selection = useObservable<number>(TABS.browse)
  const openers = useMemo(() => new Map<number, OpenRoute>(), [])
  const register = (tab: number) => (open: OpenRoute): void => { openers.set(tab, open) }
  const openHere: OpenRoute = route => openers.get(selection.value)?.(route)
  const accessory = useHasBottomBar(app) && HAS_LIQUID_GLASS ? { tabViewBottomAccessory: <BottomBar app={app} open={openHere} /> } : {}
  return (
    <TabView selection={selection} tint="label" {...SEARCH_TAB_ACTIVATION} {...accessory}>
      <Tab title={t.browse} systemImage="square.stack.fill" value={TABS.browse}>
        <RouteStack key={`browse-${content}`} app={app} register={register(TABS.browse)} root={open => <BrowseScreen app={app} open={open} exit={exit} />} />
      </Tab>
      <Tab title={t.library} systemImage="books.vertical.fill" value={TABS.library}>
        <RouteStack app={app} register={register(TABS.library)} root={open => <LibraryScreen open={open} exit={exit} />} />
      </Tab>
      <Tab title={t.downloads} systemImage="arrow.down.circle.fill" value={TABS.downloads} badge={unfinished}>
        <RouteStack app={app} register={register(TABS.downloads)} root={open => <DownloadsScreen app={app} open={open} exit={exit} />} />
      </Tab>
      <Tab title={t.search} systemImage="magnifyingglass" value={TABS.search} role="search">
        <RouteStack key={`search-${content}`} app={app} register={register(TABS.search)} root={open => <SearchScreen app={app} open={open} exit={exit} />} />
      </Tab>
    </TabView>
  )
}
