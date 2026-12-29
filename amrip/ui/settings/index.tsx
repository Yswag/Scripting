import { Button, HStack, List, Picker, Section, Text, Toggle, useState } from "scripting"
import type { LyricsFormat } from "../../services/lyrics"
import { DEFAULT_OUTPUT, isDefaultOutput, outputLocationOf, outputName, unusedBookmarkName, type OutputLocation } from "../../services/output"
import { LYRICS_FORMATS, MAX_CONCURRENCY, QUALITIES, type QualityChoice, type Settings } from "../../services/settings"
import { useAppState, type AppController } from "../app/controller"
import { useStrings, type Strings } from "../i18n"
import { explainError } from "../shared/errors"
import { Chevron, ListRow } from "../shared/list-row"
import type { OpenRoute } from "../shared/route"
import { languageSettingLabel } from "./language"
import { regionName } from "./region"

const OFF = "off"

function lyricsTitle(format: LyricsFormat, t: Strings["settings"]): string {
  switch (format) {
    case "text": return t.plainText
    case "lrc": return "LRC"
    case "enhanced-lrc": return t.wordByWord("LRC")
    case "srt": return "SRT"
    case "ttml": return "TTML"
    case "enhanced-ttml": return t.wordByWord("TTML")
  }
}

function LyricsPicker({ title, value, change }: { title: string; value: LyricsFormat | null; change: (value: LyricsFormat | null) => void }) {
  const t = useStrings().settings
  return (
    <Picker title={title} value={value ?? OFF} onChanged={(next: string) => change(next === OFF ? null : next as LyricsFormat)}>
      <Text tag={OFF}>{t.off}</Text>
      {LYRICS_FORMATS.map(format => <Text key={format} tag={format}>{lyricsTitle(format, t)}</Text>)}
    </Picker>
  )
}

function DownloadSection({ app }: { app: AppController }) {
  const t = useStrings().settings
  const [settings, setSettings] = useState<Settings>(app.settings())
  const change = (patch: Partial<Settings>): void => {
    app.configure(patch)
    setSettings(app.settings())
  }
  return (
    <>
      <Section>
        <Picker title={t.quality} value={settings.quality} onChanged={(quality: string) => change({ quality: quality as QualityChoice })}>
          {QUALITIES.map(quality => <Text key={quality} tag={quality}>{t[quality]}</Text>)}
        </Picker>
        <Picker title={t.concurrency} value={settings.concurrency} onChanged={(concurrency: number) => change({ concurrency })}>
          {Array.from({ length: MAX_CONCURRENCY }, (_, index) => <Text key={String(index)} tag={index + 1}>{t.concurrent(index + 1)}</Text>)}
        </Picker>
        <Toggle title={t.overwrite} tint="systemGreen" value={settings.overwrite} onChanged={(overwrite: boolean) => change({ overwrite })} />
      </Section>
      <Section header={<Text>{t.lyrics}</Text>}>
        <LyricsPicker title={t.embed} value={settings.embeddedLyrics} change={embeddedLyrics => change({ embeddedLyrics })} />
        <LyricsPicker title={t.file} value={settings.lyricsFile} change={lyricsFile => change({ lyricsFile })} />
      </Section>
    </>
  )
}

function OutputSection({ app }: { app: AppController }) {
  const t = useStrings().settings
  const { outputDirectory } = useAppState(app)
  const [location, setLocation] = useState<OutputLocation>(app.settings().output)
  const [error, setError] = useState<string | null>(null)

  const change = (output: OutputLocation): void => {
    app.configure({ output })
    setLocation(output)
  }

  const pick = async (): Promise<void> => {
    setError(null)
    try {
      const picked = await DocumentPicker.pickDirectoryBookmark({
        preferredName: unusedBookmarkName(),
        ...(outputDirectory === null ? {} : { initialDirectory: outputDirectory }),
      })
      if (picked !== null) change(outputLocationOf(picked.path, picked.bookmarkName))
    } catch (failure) {
      setError(explainError(failure))
    }
  }

  const reset = (): void => {
    setError(null)
    change(DEFAULT_OUTPUT)
  }

  const message = error ?? (outputDirectory === null ? t.outputUnavailable : null)
  return (
    <Section>
      <ListRow
        label={<Text foregroundStyle="label" fixedSize={{ horizontal: true, vertical: false }}>{t.output}</Text>}
        trailing={<HStack><Text foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle">{outputName(location, outputDirectory)}</Text><Chevron /></HStack>}
        action={() => { void pick() }}
      />
      {message === null ? null : <Text foregroundStyle="systemRed">{message}</Text>}
      {isDefaultOutput(location) ? null : <Button title={t.resetOutput} action={reset} />}
    </Section>
  )
}

function AccountSection({ app }: { app: AppController }) {
  const t = useStrings().settings
  const [confirming, setConfirming] = useState<boolean>(false)
  const [busy, setBusy] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)

  const logout = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await app.logout()
    } catch (failure) {
      setError(explainError(failure))
      setBusy(false)
    }
  }

  return (
    <Section>
      <Button
        title={busy ? t.loggingOut : t.logout}
        role="destructive"
        disabled={busy}
        action={() => setConfirming(true)}
        confirmationDialog={{
          title: t.confirmLogout,
          titleVisibility: "visible",
          isPresented: confirming,
          onChanged: setConfirming,
          actions: <Button title={t.logout} role="destructive" action={() => { void logout() }} />,
        }}
      />
      {error === null ? null : <Text foregroundStyle="systemRed">{error}</Text>}
    </Section>
  )
}

function ContentSection({ app, open }: { app: AppController; open: OpenRoute }) {
  const t = useStrings().settings
  const { region, language, playback } = useAppState(app)
  return (
    <Section>
      <Toggle title={t.playback} tint="systemGreen" value={playback} onChanged={(next: boolean) => app.configure({ playback: next })} />
      <ListRow
        label={<Text foregroundStyle="label">{t.language}</Text>}
        trailing={<HStack><Text foregroundStyle="secondaryLabel">{languageSettingLabel(language)}</Text><Chevron /></HStack>}
        action={() => open({ kind: "language" })}
      />
      <ListRow
        label={<Text foregroundStyle="label">{t.region}</Text>}
        trailing={<HStack><Text foregroundStyle="secondaryLabel">{regionName(region)}</Text><Chevron /></HStack>}
        action={() => open({ kind: "region" })}
      />
    </Section>
  )
}

export function SettingsScreen({ app, open }: { app: AppController; open: OpenRoute }) {
  const t = useStrings().settings
  return (
    <List navigationTitle={t.title} navigationBarTitleDisplayMode="inline">
      <DownloadSection app={app} />
      <OutputSection app={app} />
      <ContentSection app={app} open={open} />
      <AccountSection app={app} />
    </List>
  )
}
