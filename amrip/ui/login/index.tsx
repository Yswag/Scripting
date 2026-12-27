import { Group, NavigationStack, useRef, useState } from "scripting"
import type { AppController, LoginOutcome } from "../app/controller"
import { strings } from "../i18n"
import { CodeForm } from "./code"
import { CredentialsForm } from "./credentials"

type Failure = Extract<LoginOutcome, { status: "failed" }>

function failureText(failure: Failure): string {
  const t = strings().login
  switch (failure.reason) {
    case "credentials": return t.wrongCredentials
    case "code": return t.wrongCode
    case "refused": return t.refused(failure.detail)
    case "unavailable": return failure.detail ?? t.unavailable
  }
}

export function LoginScreen({ app, exit }: { app: AppController; exit: () => void }) {
  const [email, setEmail] = useState<string>("")
  const [password, setPassword] = useState<string>("")
  const [busy, setBusy] = useState<boolean>(false)
  const [askingCode, setAskingCode] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)
  const pendingCode = useRef<((code: string | null) => void) | null>(null)

  const answerCode = (code: string | null): void => {
    const answer = pendingCode.current
    pendingCode.current = null
    answer?.(code)
  }

  const promptCode = (): Promise<string | null> => new Promise(resolve => {
    pendingCode.current = resolve
    setAskingCode(true)
  })

  const login = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    const outcome = await app.login(email.trim(), password, promptCode)
    if (outcome.status === "done") return
    setAskingCode(false)
    setBusy(false)
    if (outcome.status === "failed") setError(failureText(outcome))
  }

  return (
    <NavigationStack>
      <Group
        navigationDestination={{
          isPresented: askingCode,
          onChanged: (presented: boolean) => {
            setAskingCode(presented)
            if (!presented) answerCode(null)
          },
          content: <CodeForm complete={answerCode} />,
        }}
      >
        <CredentialsForm
          email={email}
          password={password}
          busy={busy}
          error={error}
          changeEmail={setEmail}
          changePassword={setPassword}
          login={() => { void login() }}
          exit={exit}
        />
      </Group>
    </NavigationStack>
  )
}
