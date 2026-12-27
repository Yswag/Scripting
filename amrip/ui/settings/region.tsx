import { List, ProgressView, Section, Text, useState } from "scripting"
import type { Region } from "../../services/catalog"
import type { AppController } from "../app/controller"
import { currentLanguage, localeOf, strings, useLanguage } from "../i18n"
import { Check, ListRow } from "../shared/list-row"
import { useLoad } from "../shared/loading"
import { Failure } from "../shared/rows"

const COMMON = ["tw", "hk", "cn", "jp", "kr", "us", "gb"]

interface Regions {
  account: string
  all: Region[]
}

function RegionRow({ title, selected, choose }: { title: string; selected: boolean; choose: () => void }) {
  return (
    <ListRow
      label={<Text foregroundStyle="label" fontWeight={selected ? "bold" : "regular"}>{title}</Text>}
      trailing={selected ? <Check /> : null}
      action={choose}
    />
  )
}

export function RegionScreen({ app }: { app: AppController }) {
  const language = useLanguage()
  const locale = localeOf(language)
  const t = strings().settings
  const [selected, setSelected] = useState<string | null>(app.settings().region)
  const [filter, setFilter] = useState<string>("")
  const { state, retry } = useLoad(async (signal): Promise<Regions> => {
    const { catalog } = await app.engine()
    const [account, all] = await Promise.all([catalog.accountRegion(), catalog.regions(locale, signal)])
    return { account, all: [...all].sort((left, right) => left.name.localeCompare(right.name, locale)) }
  }, [locale])

  const choose = (region: string | null): void => {
    app.configure({ region })
    setSelected(region)
  }
  const regions = state.status === "ready" ? state.value : null
  const wanted = filter.trim().toLowerCase()
  const visible = regions?.all.filter(region => wanted === "" || region.id === wanted || region.name.toLowerCase().includes(wanted)) ?? []
  const common = wanted !== "" ? [] : COMMON.flatMap(id => regions?.all.filter(region => region.id === id) ?? [])
  const others = visible.filter(region => !common.includes(region))
  const accountName = regions?.all.find(region => region.id === regions.account)?.name

  return (
    <List navigationTitle={t.region} navigationBarTitleDisplayMode="inline" searchable={{ value: filter, onChanged: setFilter, placement: "navigationBarDrawerAlwaysDisplay" }}>
      {wanted !== "" ? null : (
        <Section>
          <RegionRow title={t.followAccount(accountName ?? null)} selected={selected === null} choose={() => choose(null)} />
        </Section>
      )}
      {state.status === "loading" ? <ProgressView frame={{ maxWidth: "infinity" }} /> : null}
      {state.status === "failed" ? <Failure message={state.message} retry={retry} /> : null}
      {[common, others].map((group, index) => group.length === 0 ? null : (
        <Section key={String(index)}>
          {group.map(region => <RegionRow key={region.id} title={region.name} selected={selected === region.id} choose={() => choose(region.id)} />)}
        </Section>
      ))}
    </List>
  )
}

export function regionName(region: string | null): string {
  if (region === null) return strings().settings.followAccount(null)
  try {
    return new Intl.DisplayNames([localeOf(currentLanguage())], { type: "region" }).of(region.toUpperCase()) ?? region.toUpperCase()
  } catch {
    return region.toUpperCase()
  }
}
