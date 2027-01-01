import { Button, HStack, ProgressView, Section, Spacer, Text } from "scripting"

export function ValueRow({ title, value, warn = false }: { title: string, value: string, warn?: boolean }) {
  return (
    <HStack spacing={12}>
      <Text foregroundStyle="label" lineLimit={1}>{title}</Text>
      <Spacer />
      <Text monospacedDigit foregroundStyle={warn ? "systemOrange" : "secondaryLabel"} lineLimit={1}>{value}</Text>
    </HStack>
  )
}

export function WorkingRow({ title }: { title: string }) {
  return (
    <HStack spacing={10}>
      <ProgressView />
      <Text foregroundStyle="secondaryLabel">{title}</Text>
    </HStack>
  )
}

export function FailureSection({ message, onClose }: { message: string, onClose: () => void }) {
  return (
    <Section>
      <Button action={onClose}>
        <Text font="subheadline" foregroundStyle="systemRed" multilineTextAlignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {message}
        </Text>
      </Button>
    </Section>
  )
}
