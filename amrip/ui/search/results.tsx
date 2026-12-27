import { Button, HStack, Image, LazyVStack, Spacer, Text, VStack } from "scripting"
import type { AppController } from "../app/controller"
import { useStrings } from "../i18n"
import { useDownloadIndex } from "../shared/downloads"
import { EDGE } from "../shared/paint"
import type { OpenRoute } from "../shared/route"
import { browseKey, BrowseRow, Failure, SkeletonRows } from "../shared/rows"
import { useSearch, type SearchAnswer } from "./use-search"

function AllRow({ title, action }: { title: string; action: () => void }) {
  return (
    <Button buttonStyle="plain" action={action}>
      <HStack padding={{ leading: EDGE, trailing: EDGE - 8 }} frame={{ minHeight: 52 }} contentShape="rect">
        <Text font="body" fontWeight="semibold" foregroundStyle="label">{title}</Text>
        <Spacer />
        <Image systemName="chevron.right" font="footnote" fontWeight="semibold" foregroundStyle="tertiaryLabel" frame={{ width: 44, height: 44 }} />
      </HStack>
    </Button>
  )
}

function Answer({ app, answer, open }: { app: AppController; answer: SearchAnswer; open: OpenRoute }) {
  const t = useStrings()
  const downloadFor = useDownloadIndex(app)
  const { top, groups } = answer.result
  return (
    <LazyVStack spacing={0}>
      {top.map((item, position) => <BrowseRow key={browseKey(item, position)} app={app} item={item} downloadFor={downloadFor} open={open} showType />)}
      <VStack spacing={0} padding={{ top: 16 }}>
        {groups.map(group => <AllRow key={group.id} title={t.search[group.id]} action={() => open({ kind: "search", term: answer.term, group: group.id })} />)}
      </VStack>
    </LazyVStack>
  )
}

export function SearchResults({ app, term, open }: { app: AppController; term: string; open: OpenRoute }) {
  const t = useStrings()
  const { answer, loading, error, retry } = useSearch(app, term)
  if (term === "") return null
  if (error !== null) return <Failure message={error} retry={retry} />
  if (answer === null) return <SkeletonRows count={8} />
  if (answer.result.top.length === 0 && answer.result.groups.length === 0) {
    if (loading) return <SkeletonRows count={8} />
    return <Text font="title3" foregroundStyle="secondaryLabel" multilineTextAlignment="center" padding={{ horizontal: 32, top: 80 }}>{t.search.nothing(answer.term)}</Text>
  }
  return (
    <VStack spacing={0} opacity={loading ? 0.4 : 1}>
      <Answer app={app} answer={answer} open={open} />
    </VStack>
  )
}
