import { ScrollView, useEffect, useState } from "scripting"
import type { AppController } from "../app/controller"
import { useStrings } from "../i18n"
import { CloseButton } from "../shared/close-button"
import type { OpenRoute } from "../shared/route"
import { asLink, LinkResults } from "./link"
import { SearchResults } from "./results"

const DEBOUNCE = 200

export function SearchScreen({ app, open, exit }: { app: AppController; open: OpenRoute; exit: () => void }) {
  const t = useStrings()
  const [text, setText] = useState<string>("")
  const [query, setQuery] = useState<string>("")
  const link = asLink(query)

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), DEBOUNCE)
    return () => clearTimeout(timer)
  }, [text])

  return (
    <ScrollView
      navigationTitle={t.tabs.search}
      navigationBarTitleDisplayMode="large"
      toolbar={{ topBarLeading: <CloseButton exit={exit} /> }}
      scrollDismissesKeyboard="immediately"
      searchable={{ value: text, onChanged: setText }}
      onSubmit={{ triggers: "search", action: () => setQuery(text.trim()) }}
      autocorrectionDisabled
      textInputAutocapitalization="never"
    >
      {link === null
        ? <SearchResults app={app} term={query} open={open} />
        : <LinkResults key={link} app={app} link={link} open={open} />}
    </ScrollView>
  )
}
