import { List, Section, Text, VStack, useMemo, useState } from "scripting"
import type { Language } from "../../services/settings"
import { useAppState, type AppController } from "../app/controller"
import { allLanguages, displayNameOf, languageName, localeOf, searchLanguages, strings, useLanguage, type LanguageEntry } from "../i18n"
import { Check, ListRow } from "../shared/list-row"

function LanguageRow({ title, subtitle, selected, choose }: { title: string; subtitle: string | null; selected: boolean; choose: () => void }) {
  return (
    <ListRow
      label={
        <VStack alignment="leading" spacing={2} padding={{ vertical: 4 }}>
          <Text foregroundStyle="label" fontWeight={selected ? "bold" : "regular"}>{title}</Text>
          {subtitle === null ? null : <Text font="footnote" foregroundStyle="secondaryLabel">{subtitle}</Text>}
        </VStack>
      }
      trailing={selected ? <Check /> : null}
      action={choose}
    />
  )
}

export function LanguageScreen({ app }: { app: AppController }) {
  const active = useLanguage()
  const locale = localeOf(active)
  const t = strings().settings
  const { language: selected } = useAppState(app)
  const [filter, setFilter] = useState<string>("")

  const displayNames = useMemo<Intl.DisplayNames | null>(() => {
    try {
      return new Intl.DisplayNames([locale], { type: "language" })
    } catch {
      return null
    }
  }, [locale])

  const choose = (next: Language | null): void => {
    app.configure({ language: next })
  }

  const wanted = filter.trim()
  const visible = useMemo<readonly LanguageEntry[]>(() => wanted === "" ? allLanguages() : searchLanguages(wanted, locale), [wanted, locale])

  return (
    <List navigationTitle={t.language} navigationBarTitleDisplayMode="inline" searchable={{ value: filter, onChanged: setFilter, placement: "navigationBarDrawerAlwaysDisplay" }}>
      {wanted !== "" ? null : (
        <Section>
          <LanguageRow title={t.followSystem} subtitle={null} selected={selected === null} choose={() => choose(null)} />
        </Section>
      )}
      {visible.length === 0 ? null : (
        <Section>
          {visible.map(entry => (
            <LanguageRow
              key={entry.id}
              title={entry.name}
              subtitle={displayNameOf(entry, displayNames)}
              selected={selected === entry.id}
              choose={() => choose(entry.id)}
            />
          ))}
        </Section>
      )}
    </List>
  )
}

export function languageSettingLabel(language: Language | null): string {
  return language === null ? strings().settings.followSystem : languageName(language)
}
