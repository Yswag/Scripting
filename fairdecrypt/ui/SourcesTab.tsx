import { Button, EmptyView, ForEach, List, Menu, NavigationLink, NavigationStack, Picker, ProgressView, Section, Text, VStack, useEffect, useState } from "scripting"
import { LANGUAGE_MENU, LANGUAGE_NAMES, languageChoice, t, type Language, type LanguageChoice } from "./i18n"
import { EmptyState, EncryptionBadge, IpaCard, ROW_INSETS, RowSurface, deleteSwipe, useMeta } from "./parts"
import { IS_MAC } from "./platform"
import { SourceDetail } from "./SourceDetail"
import { useFiles, type FileEntry } from "./useFiles"
import { duplicatePaths, existingOutput, factsLine, importSources, listSources, loadMeta, removeFile, type IpaFile } from "./store"

function SourceRow({ file, duplicate, onRemove, onOpen }: {
  file: IpaFile
  duplicate: boolean
  onRemove: (file: IpaFile) => void
  onOpen?: () => void
}) {
  const meta = useMeta(file)
  const product = existingOutput(meta)
  const patched = product !== null && product.endsWith("-patched.ipa")
  const card = (
    <IpaCard
      file={file}
      meta={meta}
      subtitle={factsLine(meta, file.bytes)}
      note={duplicate ? file.fileName : undefined}
      trailing={<EncryptionBadge encrypted={meta?.encrypted ?? null} decrypted={product !== null} patched={patched} />}
    />
  )
  return (
      <VStack
        listRowBackground={<RowSurface iconPath={meta?.iconPath ?? null} />}
        listRowInsets={ROW_INSETS}
        trailingSwipeActions={deleteSwipe(() => onRemove(file))}
        contextMenu={{
          menuItems: <Button title={t("common.delete")} systemImage="trash" role="destructive" action={() => onRemove(file)} />,
        }}
      >
        {IS_MAC ? (
          <VStack frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect" onTapGesture={onOpen}>
            {card}
          </VStack>
        ) : (
          <NavigationLink destination={<SourceDetail file={file} />}>{card}</NavigationLink>
        )}
      </VStack>
  )
}

const LANGUAGES: Language[] = ["zh-Hant", "zh-Hans", "en"]

export function SourcesTab({ onClose, onLanguageChange }: {
  onClose: () => void
  onLanguageChange: (choice: LanguageChoice) => void
}) {
  const { items, files, refresh, animateRefresh } = useFiles(listSources)
  const [selected, setSelected] = useState<IpaFile | null>(null)
  const [busy, setBusy] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)
  const [, setMetaReady] = useState<number>(0)

  useEffect(() => {
    let alive = true
    void Promise.all(files.map(loadMeta)).then(() => alive && setMetaReady(Date.now()))
    return () => {
      alive = false
    }
  }, [files])

  const duplicates = duplicatePaths(files)

  async function importIPA(): Promise<void> {
    setBusy(true)
    try {
      await importSources()
      refresh()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem))
    } finally {
      setBusy(false)
    }
  }

  async function remove(file: IpaFile): Promise<void> {
    const confirmed = await Dialog.confirm({
      title: t("sources.deleteTitle"),
      message: file.fileName,
      confirmLabel: t("common.delete"),
    })
    if (!confirmed) return
    await removeFile(file)
    animateRefresh()
  }

  const languageMenu = (
    <Menu key="language" title={t("settings.language")} systemImage="globe">
      <Picker
        title={t("settings.language")}
        value={languageChoice()}
        onChanged={(value: string) => onLanguageChange(value as LanguageChoice)}
        pickerStyle="inline"
      >
        <Text tag="system">{t("settings.system")}</Text>
        {LANGUAGES.map(language => (
          <Text key={language} tag={language}>
            {LANGUAGE_NAMES[language]}
          </Text>
        ))}
      </Picker>
    </Menu>
  )

  return (
    <NavigationStack>
      <List
        navigationTitle={t("tab.sources")}
        navigationBarTitleDisplayMode="large"
        listStyle="insetGroup"
        listRowSpacing={12}
        refreshable={async () => refresh()}
        onAppear={refresh}
        navigationDestination={IS_MAC ? {
          isPresented: selected !== null,
          onChanged: (shown: boolean) => {
            if (!shown) setSelected(null)
          },
          content: selected ? <SourceDetail file={selected} /> : <EmptyView />,
        } : undefined}
        toast={{
          message: error ?? "",
          isPresented: error !== null,
          onChanged: (shown: boolean) => !shown && setError(null),
          position: "bottom",
        }}
        toolbar={{
          topBarLeading: <Button title={t("common.close")} systemImage="xmark" action={onClose} />,
          topBarTrailing: [
            ...(LANGUAGE_MENU ? [languageMenu] : []),
            busy ? (
              <ProgressView key="import" />
            ) : (
              <Button key="import" title={t("sources.import")} systemImage="plus" action={importIPA} />
            ),
          ],
        }}
      >
        {files.length === 0 ? (
          <EmptyState
            systemName="square.and.arrow.down.on.square"
            title={t("sources.empty")}
            actionTitle={t("sources.import")}
            action={importIPA}
          />
        ) : null}
        <Section>
          <ForEach
            data={items}
            builder={(file: FileEntry) => (
              <SourceRow key={file.id} file={file} duplicate={duplicates.has(file.path)} onRemove={file => void remove(file)} onOpen={IS_MAC ? () => setSelected(file) : undefined} />
            )}
          />
        </Section>
      </List>
    </NavigationStack>
  )
}
