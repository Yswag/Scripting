import {
  VStack,
  HStack,
  Text,
  Spacer,
  Button,
  Toggle,
  TextField,
  SecureField,
  Rectangle,
  ScrollView,
  Group,
  Picker,
  Image,
  useState,
} from "scripting"
import type { SaveMode } from "../gateway"
import { DestinationPicker } from "./DestinationPicker"
import { destinationLine } from "../destination-label"
import { readCredentialOverrides, saveCredentialOverrides } from "../../telegram/credentials"
import type { AppStore } from "../store"
import { useAppState } from "../useAppState"
import { usePalette, fonts, layout } from "../theme"
import { UnderlineField } from "../components/UnderlineField"
import { Cta } from "../components/Cta"
import { t } from "../i18n"

export interface CredentialDraft {
  custom: boolean
  apiId: string
  apiHash: string
  feedback: { text: string; problem: boolean } | null
}

export interface SettingsActions {
  close: () => void
  logOut: () => void
  openDestinations: () => void
  setSaveMode: (mode: SaveMode) => void
  setCustom: (on: boolean) => void
  setApiId: (v: string) => void
  setApiHash: (v: string) => void
  save: () => void
}

export function isValidApiId(apiId: string): boolean {
  const id = apiId.trim()
  return !id || /^\d+$/.test(id)
}

function Eyebrow({ text }: { text: string }) {
  const p = usePalette()
  return <Text font={fonts.mono(11)} foregroundStyle={p.muted}>{text}</Text>
}

function FieldLabel({ text }: { text: string }) {
  const p = usePalette()
  return <Text font={fonts.mono(11)} foregroundStyle={p.muted} padding={{ top: 16 }}>{text}</Text>
}

export function SettingsView({
  username,
  loggedIn,
  loggingOut,
  saveMode,
  destinationText,
  creds,
  actions,
}: {
  username: string | null
  loggedIn: boolean
  loggingOut: boolean
  saveMode: SaveMode
  destinationText: string
  creds: CredentialDraft
  actions: SettingsActions
}) {
  const p = usePalette()
  const s = t().settings
  const [confirming, setConfirming] = useState(false)
  const [idFocused, setIdFocused] = useState(false)
  const [hashFocused, setHashFocused] = useState(false)

  return (
    <ScrollView
      background={<Rectangle fill={p.paper} ignoresSafeArea={true} />}
      presentationDetents={["medium", "large"]}
      presentationDragIndicator="visible"
      interactiveDismissDisabled={loggingOut}
    >
      <VStack alignment="leading" spacing={0} padding={{ horizontal: layout.margin, top: 24, bottom: 32 }}>
        <HStack>
          <Text font={fonts.title(26)} foregroundStyle={p.ink}>{s.title}</Text>
          <Spacer />
          <Button action={actions.close} buttonStyle="plain" disabled={loggingOut}>
            <Text font={fonts.ping(15, "Semibold")} foregroundStyle={p.ink}>{s.done}</Text>
          </Button>
        </HStack>

        <VStack alignment="leading" spacing={8} padding={{ top: 28 }}>
          <Eyebrow text={s.account} />
          <HStack>
            <Text font={fonts.ping(17, "Medium")} foregroundStyle={loggedIn ? p.ink : p.muted}>
              {loggedIn ? (username ? `@${username}` : s.loggedIn) : s.notLoggedIn}
            </Text>
            <Spacer />
            {loggedIn ? (
              <Button
                action={() => setConfirming(true)}
                buttonStyle="plain"
                disabled={loggingOut}
                confirmationDialog={{
                  title: s.switchAccount,
                  titleVisibility: "visible",
                  isPresented: confirming,
                  onChanged: setConfirming,
                  actions: (
                    <Group>
                      <Button title={s.logOut} role="destructive" action={actions.logOut} />
                      <Button title={s.cancel} role="cancel" action={() => setConfirming(false)} />
                    </Group>
                  ),
                }}
              >
                <Text font={fonts.ping(13, "Medium")} foregroundStyle={p.vermilion}>
                  {loggingOut ? s.loggingOut : s.switchAccount}
                </Text>
              </Button>
            ) : null}
          </HStack>
        </VStack>

        <Rectangle fill={p.hairline} frame={{ height: 1, maxWidth: "infinity" }} padding={{ vertical: 24 }} />

        <VStack alignment="leading" spacing={8}>
          <Eyebrow text={s.destination} />
          <Button action={actions.openDestinations} buttonStyle="plain" disabled={!loggedIn || loggingOut}>
            <HStack spacing={12} contentShape="rect">
              <Text
                font={fonts.ping(17, "Medium")}
                foregroundStyle={loggedIn ? p.ink : p.muted}
                lineLimit={1}
                truncationMode="middle"
              >
                {destinationText}
              </Text>
              <Spacer />
              <Image systemName="chevron.right" foregroundStyle={p.muted} font={13} />
            </HStack>
          </Button>
        </VStack>

        <Rectangle fill={p.hairline} frame={{ height: 1, maxWidth: "infinity" }} padding={{ vertical: 24 }} />

        <VStack alignment="leading" spacing={12}>
          <Eyebrow text={s.saveMode} />
          <Picker
            title={s.saveMode}
            value={saveMode}
            onChanged={(v: string) => actions.setSaveMode(v === "reference" ? "reference" : v === "reupload" ? "reupload" : "forward")}
            pickerStyle="segmented"
            disabled={loggingOut}
          >
            <Text tag="forward">{s.forward}</Text>
            <Text tag="reference">{s.reference}</Text>
            <Text tag="reupload">{s.reupload}</Text>
          </Picker>
          <Text font={fonts.ping(13)} foregroundStyle={p.muted}>{s.saveModeHint[saveMode]}</Text>
        </VStack>

        <Rectangle fill={p.hairline} frame={{ height: 1, maxWidth: "infinity" }} padding={{ vertical: 24 }} />

        <VStack alignment="leading" spacing={0}>
          <HStack>
            <Eyebrow text={s.credentials} />
            <Spacer />
            <Text font={fonts.mono(11)} foregroundStyle={p.muted}>{creds.custom ? s.customCredentials : s.builtinCredentials}</Text>
          </HStack>
          <Toggle value={creds.custom} onChanged={actions.setCustom} tint={p.vermilion} padding={{ top: 12 }}>
            <Text font={fonts.ping(15, "Medium")} foregroundStyle={p.ink}>{s.useCustomCredentials}</Text>
          </Toggle>
          {creds.custom ? (
            <VStack alignment="leading" spacing={0}>
              <FieldLabel text="api_id" />
              <UnderlineField focused={idFocused}>
                <TextField
                  title=""
                  value={creds.apiId}
                  onChanged={actions.setApiId}
                  onFocus={() => setIdFocused(true)}
                  onBlur={() => setIdFocused(false)}
                  keyboardType="numberPad"
                  frame={{ maxWidth: "infinity" }}
                  font={fonts.mono(14)}
                  foregroundStyle={p.ink}
                  tint={p.ink}
                />
              </UnderlineField>
              <FieldLabel text="api_hash" />
              <UnderlineField focused={hashFocused}>
                <SecureField
                  title=""
                  value={creds.apiHash}
                  onChanged={actions.setApiHash}
                  onFocus={() => setHashFocused(true)}
                  onBlur={() => setHashFocused(false)}
                  frame={{ maxWidth: "infinity" }}
                  font={fonts.mono(14)}
                  foregroundStyle={p.ink}
                  tint={p.ink}
                />
              </UnderlineField>
              <VStack padding={{ top: 20 }}>
                <Cta title={s.saveCredentials} enabled={true} busy={false} onPress={actions.save} />
              </VStack>
              {creds.feedback ? (
                <Text
                  font={fonts.mono(11)}
                  foregroundStyle={creds.feedback.problem ? p.vermilion : p.muted}
                  padding={{ top: 10 }}
                >
                  {creds.feedback.text}
                </Text>
              ) : null}
            </VStack>
          ) : null}
        </VStack>
      </VStack>
    </ScrollView>
  )
}

function initialDraft(): CredentialDraft {
  const o = readCredentialOverrides()
  return { custom: o.apiId.length > 0 || o.apiHash.length > 0, apiId: o.apiId, apiHash: o.apiHash, feedback: null }
}

export function SettingsSheet({ store, onClose }: { store: AppStore; onClose: () => void }) {
  const { username, mode, saveMode, destination } = useAppState(store)
  const [creds, setCreds] = useState<CredentialDraft>(initialDraft)
  const [loggingOut, setLoggingOut] = useState(false)
  const [picking, setPicking] = useState(false)

  if (picking) {
    return <DestinationPicker store={store} current={destination} onDone={() => setPicking(false)} />
  }

  const patch = (next: Partial<CredentialDraft>) => setCreds({ ...creds, ...next })

  return (
    <SettingsView
      username={username}
      loggedIn={mode === "main"}
      loggingOut={loggingOut}
      saveMode={saveMode}
      destinationText={destinationLine(destination)}
      creds={creds}
      actions={{
        close: onClose,
        openDestinations: () => {
          Keyboard.hide()
          setPicking(true)
        },
        setSaveMode: (m) => {
          HapticFeedback.selection()
          store.setSaveMode(m)
        },
        logOut: async () => {
          setLoggingOut(true)
          await store.logOut()
          setLoggingOut(false)
          onClose()
        },
        setCustom: (on) => {
          HapticFeedback.selection()
          if (on) return patch({ custom: true, feedback: null })
          saveCredentialOverrides("", "")
          setCreds({ custom: false, apiId: "", apiHash: "", feedback: null })
        },
        setApiId: (v) => patch({ apiId: v, feedback: null }),
        setApiHash: (v) => patch({ apiHash: v, feedback: null }),
        save: () => {
          if (!isValidApiId(creds.apiId)) {
            HapticFeedback.notificationError()
            return patch({ feedback: { text: t().settings.apiIdDigitsOnly, problem: true } })
          }
          saveCredentialOverrides(creds.apiId, creds.apiHash)
          Keyboard.hide()
          HapticFeedback.lightImpact()
          if (!creds.apiId.trim() && !creds.apiHash.trim()) {
            return setCreds({ custom: false, apiId: "", apiHash: "", feedback: null })
          }
          patch({ feedback: { text: t().settings.credentialsSaved, problem: false } })
        },
      }}
    />
  )
}
