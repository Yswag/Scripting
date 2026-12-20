import { Button, ForEach, Group, List, NavigationLink, NavigationStack, Section, VStack } from "scripting"
import { formatDate, t } from "./i18n"
import { LibraryDetail } from "./LibraryDetail"
import { EmptyState, EncryptionBadge, IpaCard, ROW_INSETS, RowSurface, deleteSwipe, useMeta } from "./parts"
import { factsLine, listLibrary, removeFile, type IpaFile } from "./store"
import { useFiles, type FileEntry } from "./useFiles"

function share(file: IpaFile): void {
  void ShareSheet.present([file.path])
}

function LibraryRow({ file, onRemove }: { file: IpaFile; onRemove: (file: IpaFile) => void }) {
  const meta = useMeta(file)
  const patched = /-patched\.ipa$/i.test(file.fileName)
  return (
      <VStack
        listRowBackground={<RowSurface iconPath={meta?.iconPath ?? null} />}
        listRowInsets={ROW_INSETS}
        trailingSwipeActions={deleteSwipe(() => onRemove(file))}
        contextMenu={{
          menuItems: (
            <Group>
              <Button title={t("common.share")} systemImage="square.and.arrow.up" action={() => share(file)} />
              <Button title={t("common.delete")} systemImage="trash" role="destructive" action={() => onRemove(file)} />
            </Group>
          ),
        }}
      >
        <NavigationLink destination={<LibraryDetail file={file} />}>
          <IpaCard
            file={file}
            meta={meta}
            subtitle={factsLine(meta, file.bytes)}
            note={formatDate(file.modified)}
            trailing={<EncryptionBadge encrypted={false} decrypted patched={patched} />}
          />
        </NavigationLink>
      </VStack>
  )
}

export function LibraryTab({ onClose }: { onClose: () => void }) {
  const { items, files, refresh, animateRefresh } = useFiles(listLibrary)

  async function remove(file: IpaFile): Promise<void> {
    const confirmed = await Dialog.confirm({
      title: t("library.deleteTitle"),
      message: file.fileName,
      confirmLabel: t("common.delete"),
    })
    if (!confirmed) return
    await removeFile(file)
    animateRefresh()
  }

  return (
    <NavigationStack>
      <List
        navigationTitle={t("tab.library")}
        navigationBarTitleDisplayMode="large"
        listStyle="insetGroup"
        listRowSpacing={12}
        refreshable={async () => refresh()}
        onAppear={refresh}
        toolbar={{
          topBarLeading: <Button title={t("common.close")} systemImage="xmark" action={onClose} />,
        }}
      >
        {files.length === 0 ? <EmptyState systemName="tray.full" title={t("library.empty")} /> : null}
        <Section>
          <ForEach data={items} builder={(file: FileEntry) => <LibraryRow key={file.id} file={file} onRemove={file => void remove(file)} />} />
        </Section>
      </List>
    </NavigationStack>
  )
}
