import { VStack, HStack, Text, Spacer, Button, TextField, SecureField, Rectangle, useState, useEffect, useRef } from "scripting"
import type { AppStore, LoginState, LoginStep } from "../store"
import { t, errorText } from "../i18n"
import { useAppState } from "../useAppState"
import { usePalette, fonts, layout } from "../theme"
import { Header } from "../components/Header"
import { UnderlineField } from "../components/UnderlineField"
import { Cta } from "../components/Cta"

export interface LoginActions {
  setDraft: (value: string) => void
  submit: () => void
  resend: () => void
  changePhone: () => void
  openSettings?: () => void
}

function infoLine(login: LoginState): string {
  const s = t().login
  if (login.step === "code") return `${s.delivery[login.delivery]} · ${login.phone}`
  if (login.step === "password" && login.passwordHint) return s.passwordHint(login.passwordHint)
  return ""
}

function ctaTitle(login: LoginState): string {
  const s = t().login
  if (login.activity === "sending") return s.sending
  if (login.activity === "verifying") return login.step === "password" ? s.verifying : s.signingIn
  return s.steps[login.step].cta
}

function canSubmit(login: LoginState): boolean {
  if (login.step === "phone") return login.draft.length >= 7
  if (login.step === "code") return login.draft.length >= 4
  return login.draft.length > 0
}

export function LoginView({ login, actions }: { login: LoginState; actions: LoginActions }) {
  const p = usePalette()
  const [focused, setFocused] = useState(false)
  const s = t().login
  const copy = s.steps[login.step]
  const busy = login.activity !== null
  const hint = login.error ? errorText(login.error) : infoLine(login)
  const inputFont = fonts.mono(16)

  const input =
    login.step === "password" ? (
      <SecureField
        key="password"
        title=""
        value={login.draft}
        onChanged={actions.setDraft}
        autofocus={true}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        textContentType="password"
        submitLabel="go"
        onSubmit={actions.submit}
        frame={{ maxWidth: "infinity" }}
        font={inputFont}
        foregroundStyle={p.ink}
        tint={p.ink}
        disabled={busy}
      />
    ) : (
      <TextField
        key={login.step}
        title=""
        value={login.draft}
        onChanged={actions.setDraft}
        autofocus={true}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType={login.step === "phone" ? "phonePad" : "numberPad"}
        textContentType={login.step === "phone" ? "telephoneNumber" : "oneTimeCode"}
        onSubmit={actions.submit}
        frame={{ maxWidth: "infinity" }}
        font={inputFont}
        foregroundStyle={p.ink}
        tint={p.ink}
        disabled={busy}
      />
    )

  return (
    <VStack
      spacing={0}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
      background={<Rectangle fill={p.paper} ignoresSafeArea={true} />}
      interactiveDismissDisabled={busy}
      safeAreaInset={{
        bottom: {
          content: (
            <VStack
              frame={{ maxWidth: "infinity" }}
              padding={{ horizontal: layout.margin, bottom: 12, top: 8 }}
              background={<Rectangle fill={p.paper} ignoresSafeArea={true} />}
            >
              <Cta title={ctaTitle(login)} enabled={canSubmit(login)} busy={busy} onPress={actions.submit} />
            </VStack>
          ),
        },
      }}
    >
      <Header onSettings={actions.openSettings} />
      <VStack alignment="leading" spacing={0} padding={{ horizontal: layout.margin, top: 34 }}>
        <Text font={fonts.mono(11)} foregroundStyle={p.muted}>{copy.eyebrow}</Text>
        <Text
          font={fonts.title(36)}
          foregroundStyle={p.ink}
          padding={{ top: 10 }}
          lineSpacing={2}
          fixedSize={{ horizontal: false, vertical: true }}
        >
          {copy.headline}
        </Text>
        <VStack padding={{ top: 34 }}>
          <UnderlineField focused={focused} prefix={login.step === "phone" ? "+" : undefined}>
            {input}
          </UnderlineField>
        </VStack>
        <Text
          font={fonts.mono(11)}
          foregroundStyle={login.error ? p.vermilion : p.muted}
          padding={{ top: 10 }}
          frame={{ minHeight: 16, alignment: "leading" }}
        >
          {hint}
        </Text>
        {login.step === "code" ? (
          <HStack padding={{ top: 12 }}>
            <Button action={actions.changePhone} buttonStyle="plain" disabled={busy}>
              <Text font={fonts.ping(12)} foregroundStyle={p.muted}>{s.changePhone}</Text>
            </Button>
            <Spacer />
            <Button action={actions.resend} buttonStyle="plain" disabled={busy}>
              <Text font={fonts.ping(12)} foregroundStyle={p.muted}>{s.resendCode}</Text>
            </Button>
          </HStack>
        ) : null}
      </VStack>
      <Spacer />
    </VStack>
  )
}

function useLoginHaptics(login: LoginState): void {
  const lastStep = useRef<LoginStep>(login.step)
  useEffect(() => {
    if (login.error) HapticFeedback.notificationError()
  }, [login.error])
  useEffect(() => {
    if (lastStep.current !== login.step && login.step !== "phone") HapticFeedback.lightImpact()
    lastStep.current = login.step
  }, [login.step])
}

export function LoginScreen({ store, onOpenSettings }: { store: AppStore; onOpenSettings?: () => void }) {
  const { login } = useAppState(store)
  useLoginHaptics(login)
  return (
    <LoginView
      login={login}
      actions={{
        setDraft: (v) => store.setLoginDraft(v),
        submit: () => void store.submitLogin(),
        resend: () => void store.resendCode(),
        changePhone: () => store.changePhone(),
        openSettings: onOpenSettings,
      }}
    />
  )
}
