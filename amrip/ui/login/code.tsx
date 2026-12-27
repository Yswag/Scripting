import { Form, ProgressView, Section, TextField, useState } from "scripting"
import { useStrings } from "../i18n"

const LENGTH = 6

export function CodeForm({ complete }: { complete: (code: string) => void }) {
  const t = useStrings()
  const [code, setCode] = useState<string>("")
  const sent: boolean = code.length === LENGTH

  const change = (value: string): void => {
    if (sent) return
    const digits = value.replace(/\D/g, "").slice(0, LENGTH)
    setCode(digits)
    if (digits.length === LENGTH) complete(digits)
  }

  return (
    <Form navigationTitle={t.login.code}>
      <Section>
        <TextField
          title=""
          accessibilityLabel={t.login.code}
          value={code}
          onChanged={change}
          autofocus
          textContentType="oneTimeCode"
          keyboardType="numberPad"
          font="largeTitle"
          fontWeight="bold"
          monospacedDigit
          multilineTextAlignment="center"
          disabled={sent}
        />
      </Section>
      {sent ? (
        <Section>
          <ProgressView frame={{ maxWidth: "infinity" }} />
        </Section>
      ) : null}
    </Form>
  )
}
