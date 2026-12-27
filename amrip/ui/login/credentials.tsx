import { Button, Form, HStack, ProgressView, Section, SecureField, Spacer, Text, TextField } from "scripting"
import { useStrings } from "../i18n"

export interface CredentialsFormProps {
  email: string
  password: string
  busy: boolean
  error: string | null
  changeEmail: (value: string) => void
  changePassword: (value: string) => void
  login: () => void
  exit: () => void
}

export function CredentialsForm({ email, password, busy, error, changeEmail, changePassword, login, exit }: CredentialsFormProps) {
  const t = useStrings()
  const ready: boolean = email.trim() !== "" && password !== ""
  const submit = (): void => {
    if (ready && !busy) login()
  }
  return (
    <Form
      navigationTitle={t.login.title}
      toolbar={{ topBarLeading: <Button title={t.common.close} systemImage="xmark" labelStyle="iconOnly" action={exit} /> }}
    >
      <Section>
        <TextField
          title={t.login.account}
          value={email}
          onChanged={changeEmail}
          textContentType="username"
          keyboardType="emailAddress"
          textInputAutocapitalization="never"
          autocorrectionDisabled
          submitLabel="next"
          disabled={busy}
        />
        <SecureField
          title={t.login.password}
          value={password}
          onChanged={changePassword}
          textContentType="password"
          submitLabel="go"
          onSubmit={submit}
          disabled={busy}
        />
      </Section>
      {error === null ? null : (
        <Section>
          <Text foregroundStyle="systemRed">{error}</Text>
        </Section>
      )}
      <Section>
        <Button action={submit} disabled={!ready || busy} listRowInsets={0}>
          <HStack frame={{ minHeight: 52 }} contentShape="rect">
            <Spacer />
            {busy ? <ProgressView /> : <Text fontWeight="semibold">{t.login.title}</Text>}
            <Spacer />
          </HStack>
        </Button>
      </Section>
    </Form>
  )
}
