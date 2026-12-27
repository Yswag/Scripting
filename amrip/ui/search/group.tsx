import { LazyVStack, ScrollView } from "scripting"
import type { SearchGroup, SearchGroupId } from "../../services/catalog"
import type { AppController } from "../app/controller"
import { useStrings } from "../i18n"
import { useDownloadIndex } from "../shared/downloads"
import { DisplayError } from "../shared/errors"
import { useLoad, usePages } from "../shared/loading"
import type { OpenRoute } from "../shared/route"
import { browseKey, BrowseRow, Failure, MoreRow, SkeletonRows } from "../shared/rows"

function GroupRows({ app, group, open }: { app: AppController; group: SearchGroup; open: OpenRoute }) {
  const pages = usePages(group.loadPage, group.first, [])
  const downloadFor = useDownloadIndex(app)
  return (
    <LazyVStack spacing={0}>
      {pages.items.map((item, position) => <BrowseRow key={browseKey(item, position)} app={app} item={item} downloadFor={downloadFor} open={open} />)}
      <MoreRow pages={pages} />
    </LazyVStack>
  )
}

export function SearchGroupScreen({ app, term, group, open }: { app: AppController; term: string; group: SearchGroupId; open: OpenRoute }) {
  const t = useStrings()
  const { state, retry } = useLoad(async signal => {
    const { groups } = await (await app.engine()).catalog.search(term, signal)
    const found = groups.find(candidate => candidate.id === group)
    if (found === undefined) throw new DisplayError(t.search.nothing(term))
    return found
  }, [term, group])
  return (
    <ScrollView navigationTitle={t.search[group]} navigationBarTitleDisplayMode="inline">
      {state.status === "loading" ? <SkeletonRows count={10} round={group === "artist"} /> : null}
      {state.status === "failed" ? <Failure message={state.message} retry={retry} /> : null}
      {state.status === "ready" ? <GroupRows app={app} group={state.value} open={open} /> : null}
    </ScrollView>
  )
}
