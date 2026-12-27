import { List, Section, Text } from "scripting"
import { useStrings } from "../i18n"
import { Check, ListRow } from "../shared/list-row"
import type { HomeGroup } from "./home"

export function ShelfPicker({ groups, selected, choose }: { groups: HomeGroup[]; selected: string; choose: (id: string) => void }) {
  const t = useStrings()
  return (
    <List presentationDetents={["medium", "large"]} presentationDragIndicator="visible">
      {groups.map(group => (
        <Section key={group.id} header={<Text>{t.browse[group.id]}</Text>}>
          {group.shelves.map(shelf => (
            <ListRow
              key={shelf.id}
              label={<Text foregroundStyle="label" fontWeight={shelf.id === selected ? "bold" : "regular"}>{shelf.title}</Text>}
              trailing={shelf.id === selected ? <Check /> : null}
              action={() => choose(shelf.id)}
            />
          ))}
        </Section>
      ))}
    </List>
  )
}
