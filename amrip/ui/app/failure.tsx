import { Button, NavigationStack, Text, VStack } from "scripting"
import { useStrings } from "../i18n"

export function EngineFailure({ message, retry, exit }: { message: string; retry: () => void; exit: () => void }) {
  const t = useStrings()
  return (
    <NavigationStack>
      <VStack
        spacing={16}
        padding={{ horizontal: 32 }}
        toolbar={{ topBarLeading: <Button title={t.common.close} systemImage="xmark" labelStyle="iconOnly" action={exit} /> }}
      >
        <Text font="title2" fontWeight="bold">{t.errors.launch}</Text>
        <Text font="body" foregroundStyle="secondaryLabel" multilineTextAlignment="center" textSelection>{message}</Text>
        <Button title={t.common.retry} buttonStyle="borderedProminent" controlSize="large" action={retry} />
      </VStack>
    </NavigationStack>
  )
}
