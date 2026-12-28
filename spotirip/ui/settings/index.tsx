import {
  Button,
  HStack,
  List,
  Path,
  Picker,
  Rectangle,
  Section,
  Spacer,
  Text,
  VStack,
  ZStack,
  useState,
} from "scripting"
import { DEFAULT_OUTPUT, DUPLICATE_CHOICES, QUALITY_CHOICES, outputLocationOf, unusedBookmarkName } from "../../services/settings"
import type { Settings } from "../../services/settings"
import type { AudioQuality, DuplicateMode } from "../../services/download"
import { errorText, useAppState, type AppController } from "../app/controller"
import type { OpenRoute } from "../app/stack"
import { AvatarBadge } from "../shared/artwork"
import { ChevronIcon } from "../shared/ui"
import {
  SPOTIFY_BG,
  SPOTIFY_DANGER,
  SPOTIFY_GREEN,
  SPOTIFY_SURFACE,
  SPOTIFY_TEXT,
  SPOTIFY_TEXT_MUTED,
} from "../shared/theme"
import { pacingSummary } from "./pacing"

const QUALITY_LABELS: Record<AudioQuality, string> = {
  best: "最佳",
  flac: "FLAC",
  ogg320: "OGG 320",
  ogg160: "OGG 160",
  aac: "AAC",
}

const DUPLICATE_LABELS: Record<DuplicateMode, string> = {
  skip: "略過",
  replace: "取代",
  new: "另存",
}

function directoryName(path: string): string {
  const name: string = Path.basename(path.replace(/\/+$/, ""))
  return name === "com~apple~CloudDocs" ? "iCloud Drive" : name
}

function rowBg() {
  return <Rectangle fill={SPOTIFY_SURFACE} />
}

function LinkRow({ title, value, action }: { title: string; value: string; action: () => void }) {
  return (
    <Button buttonStyle="plain" listRowBackground={rowBg()} action={action}>
      <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
        <Text foregroundStyle={SPOTIFY_TEXT} fixedSize={{ horizontal: true, vertical: false }}>{title}</Text>
        <Text
          foregroundStyle={SPOTIFY_TEXT_MUTED}
          lineLimit={1}
          truncationMode="middle"
          frame={{ maxWidth: "infinity", alignment: "trailing" }}
        >
          {value}
        </Text>
        <ChevronIcon />
      </HStack>
    </Button>
  )
}

export function SettingsScreen({ app, open }: { app: AppController; open: OpenRoute }) {
  const state = useAppState(app)
  const settings: Settings = state.settings
  const [outputError, setOutputError] = useState<string>("")
  const [confirmingLogout, setConfirmingLogout] = useState<boolean>(false)
  const [confirmingRestore, setConfirmingRestore] = useState<boolean>(false)
  const [busy, setBusy] = useState<boolean>(false)
  const [playplayError, setPlayplayError] = useState<string>("")

  const commit = (patch: Partial<Settings>): void => {
    app.configure(patch)
  }

  const pickOutputDirectory = (): void => {
    void (async (): Promise<void> => {
      setOutputError("")
      try {
        const picked: DocumentPickerBookmarkResult | null = await DocumentPicker.pickDirectoryBookmark({
          preferredName: unusedBookmarkName(),
          ...(state.outputDirectory !== null ? { initialDirectory: state.outputDirectory } : {}),
        })
        if (picked !== null) commit(outputLocationOf(picked.path, picked.bookmarkName))
      } catch (failure) {
        setOutputError(errorText(failure))
      }
    })()
  }

  const importPack = (): void => {
    void (async (): Promise<void> => {
      setPlayplayError("")
      try {
        const paths: string[] = await DocumentPicker.pickFiles()
        if (paths.length === 0) return
        setBusy(true)
        await app.importPlayplay(paths[0])
      } catch (failure) {
        setPlayplayError(errorText(failure))
      } finally {
        setBusy(false)
      }
    })()
  }

  const outputMessage: string = outputError !== "" ? outputError : state.outputDirectory === null ? "無法存取，請重新選擇" : ""
  const customOutput: boolean = settings.outputBookmark !== "" || settings.outputDirectory !== DEFAULT_OUTPUT.outputDirectory

  return (
    <ZStack navigationTitle="設定" navigationBarTitleDisplayMode="inline">
      <Rectangle fill={SPOTIFY_BG} ignoresSafeArea={true} />
      <List listStyle="insetGroup" scrollContentBackground="hidden" tint={SPOTIFY_GREEN}>
        <Section header={<Text foregroundStyle={SPOTIFY_TEXT_MUTED}>帳號</Text>}>
          {state.signedIn ? (
            <>
              <HStack spacing={12} padding={{ vertical: 4 }} listRowBackground={rowBg()}>
                <AvatarBadge name={state.username} url="" size={38} />
                <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  <Text font="headline" foregroundStyle={SPOTIFY_TEXT} lineLimit={1}>
                    {state.username}
                  </Text>
                  <Text font="caption" foregroundStyle={SPOTIFY_GREEN}>
                    已登入
                  </Text>
                </VStack>
              </HStack>
              <Button
                title="登出"
                role="destructive"
                tint={SPOTIFY_DANGER}
                listRowBackground={rowBg()}
                action={() => setConfirmingLogout(true)}
                confirmationDialog={{
                  title: "登出 Spotify",
                  titleVisibility: "visible",
                  isPresented: confirmingLogout,
                  onChanged: setConfirmingLogout,
                  actions: <Button title="登出" role="destructive" action={() => { app.logout() }} />,
                }}
              />
            </>
          ) : (
            <Button
              title="登入 Spotify"
              systemImage="person.circle"
              tint={SPOTIFY_GREEN}
              listRowBackground={rowBg()}
              action={() => open({ kind: "login" })}
            />
          )}
        </Section>

        <Section header={<Text foregroundStyle={SPOTIFY_TEXT_MUTED}>下載</Text>}>
          <Picker
            title="音質"
            value={settings.quality}
            listRowBackground={rowBg()}
            onChanged={(value: string) => commit({ quality: value as AudioQuality })}
          >
            {QUALITY_CHOICES.map((quality: AudioQuality) => (
              <Text key={quality} tag={quality}>{QUALITY_LABELS[quality]}</Text>
            ))}
          </Picker>
          <Picker
            title="並發"
            value={settings.concurrency}
            listRowBackground={rowBg()}
            onChanged={(value: number) => commit({ concurrency: value })}
          >
            {[1, 2, 3].map((count: number) => (
              <Text key={String(count)} tag={count}>{String(count)}</Text>
            ))}
          </Picker>
          <Picker
            title="重複"
            value={settings.onDuplicate}
            listRowBackground={rowBg()}
            onChanged={(value: string) => commit({ onDuplicate: value as DuplicateMode })}
          >
            {DUPLICATE_CHOICES.map((mode: DuplicateMode) => (
              <Text key={mode} tag={mode}>{DUPLICATE_LABELS[mode]}</Text>
            ))}
          </Picker>
          <LinkRow title="配速" value={pacingSummary(settings)} action={() => open({ kind: "pacing" })} />
          <LinkRow title="檔名" value={settings.template} action={() => open({ kind: "template" })} />
          <LinkRow
            title="輸出目錄"
            value={directoryName(state.outputDirectory ?? settings.outputDirectory)}
            action={pickOutputDirectory}
          />
          {outputMessage !== "" ? (
            <Text font="footnote" foregroundStyle={SPOTIFY_DANGER} listRowBackground={rowBg()}>
              {outputMessage}
            </Text>
          ) : null}
          {customOutput ? (
            <Button
              title="還原預設目錄"
              tint={SPOTIFY_GREEN}
              listRowBackground={rowBg()}
              action={() => { setOutputError(""); commit({ ...DEFAULT_OUTPUT }) }}
            />
          ) : null}
        </Section>

        <Section header={<Text foregroundStyle={SPOTIFY_TEXT_MUTED}>PlayPlay 資源</Text>}>
          <HStack padding={{ vertical: 4 }} listRowBackground={rowBg()}>
            <Text foregroundStyle={SPOTIFY_TEXT}>來源</Text>
            <Spacer />
            <Text foregroundStyle={SPOTIFY_TEXT_MUTED}>{state.playplay.source === "custom" ? "自訂" : "內建"}</Text>
          </HStack>
          <HStack padding={{ vertical: 4 }} listRowBackground={rowBg()}>
            <Text foregroundStyle={SPOTIFY_TEXT}>版本</Text>
            <Spacer />
            <Text foregroundStyle={SPOTIFY_TEXT_MUTED}>{state.playplay.clientVersion}</Text>
          </HStack>
          <Button
            title={busy ? "匯入中…" : "匯入資源包"}
            systemImage="square.and.arrow.down"
            tint={SPOTIFY_GREEN}
            disabled={busy}
            listRowBackground={rowBg()}
            action={importPack}
          />
          {state.playplay.source === "custom" ? (
            <Button
              title="還原內建"
              role="destructive"
              tint={SPOTIFY_DANGER}
              disabled={busy}
              listRowBackground={rowBg()}
              action={() => setConfirmingRestore(true)}
              confirmationDialog={{
                title: "還原內建資源",
                titleVisibility: "visible",
                isPresented: confirmingRestore,
                onChanged: setConfirmingRestore,
                actions: <Button title="還原" role="destructive" action={() => { app.restorePlayplay() }} />,
              }}
            />
          ) : null}
          {playplayError === "" ? null : (
            <Text font="footnote" foregroundStyle={SPOTIFY_DANGER} listRowBackground={rowBg()}>
              {playplayError}
            </Text>
          )}
        </Section>
      </List>
    </ZStack>
  )
}
