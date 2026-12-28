import { Tab, TabView, useObservable } from "scripting"
import { BrowseScreen } from "../browse"
import { DownloadsScreen } from "../downloads"
import { LibraryScreen } from "../library"
import { SearchScreen } from "../search"
import { HAS_LIQUID_GLASS, SPOTIFY_GREEN } from "../shared/theme"
import type { AppController } from "./controller"
import { RouteStack } from "./stack"

const TABS = { home: 0, library: 1, downloads: 2, search: 3 }
const SEARCH_TAB_ACTIVATION: { tabViewSearchActivation?: "searchTabSelection" } = HAS_LIQUID_GLASS
  ? { tabViewSearchActivation: "searchTabSelection" }
  : {}

export function MainTabs({ app, unfinished, exit }: { app: AppController; unfinished: number; exit: () => void }) {
  const selection = useObservable<number>(TABS.home)
  return (
    <TabView selection={selection} tint={SPOTIFY_GREEN} {...SEARCH_TAB_ACTIVATION}>
      <Tab title="首頁" systemImage="house.fill" value={TABS.home}>
        <RouteStack app={app} root={open => <BrowseScreen app={app} open={open} exit={exit} />} />
      </Tab>
      <Tab title="我的" systemImage="books.vertical.fill" value={TABS.library}>
        <RouteStack app={app} root={open => <LibraryScreen app={app} open={open} exit={exit} />} />
      </Tab>
      <Tab title="下載" systemImage="arrow.down.circle.fill" value={TABS.downloads} badge={unfinished}>
        <RouteStack app={app} root={open => <DownloadsScreen app={app} open={open} exit={exit} />} />
      </Tab>
      <Tab title="搜尋" systemImage="magnifyingglass" value={TABS.search} role="search">
        <RouteStack app={app} root={open => <SearchScreen app={app} open={open} />} />
      </Tab>
    </TabView>
  )
}
