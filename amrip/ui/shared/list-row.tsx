import { Button, HStack, Image, Spacer, type VirtualNode } from "scripting"
import { EDGE } from "./paint"

const HEIGHT = 52

export function ListRow({ label, trailing = null, action }: { label: VirtualNode; trailing?: VirtualNode | null; action: () => void }) {
  return (
    <Button buttonStyle="plain" action={action} listRowInsets={0}>
      <HStack padding={{ horizontal: EDGE }} frame={{ minHeight: HEIGHT }} contentShape="rect">
        {label}
        <Spacer />
        {trailing}
      </HStack>
    </Button>
  )
}

export function Chevron() {
  return <Image systemName="chevron.right" font="footnote" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
}

export function Check() {
  return <Image systemName="checkmark" fontWeight="bold" foregroundStyle="label" />
}
