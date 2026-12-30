import { Button, EmptyView, ForEach, Group, List, NavigationLink, NavigationStack, Section, VStack, useState } from "scripting"
import { formatDate, t } from "./i18n"
import { LibraryDetail } from "./LibraryDetail"
import { EmptyState, EncryptionBadge, IpaCard, ROW_INSETS, RowSurface, deleteSwipe, useMeta } from "./parts"
import { IS_MAC } from "./platform"
import { factsLine, listLibrary, removeFile, type IpaFile } from "./store"
import { useFiles, type FileEntry } from "./useFiles"

function share(file: IpaFile): void {
  void ShareSheet.present([file.path])
}

function LibraryRow({ file, onRemove, onOpen }: { file: IpaFile; onRemove: (file: IpaFile) => void; onOpen?: () => void }) {
  const meta = useMeta(file)
  const patched = /-patched\.ipa$/i.test(file.fileName)
  const card = (
    <IpaCard
      file={file}
      meta={meta}
      subtitle={factsLine(meta, file.bytes)}
      note={formatDate(file.modified)}
      trailing={<EncryptionBadge encrypted={false} decrypted patched={patched} />}
    />
  )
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
        {IS_MAC ? (
          <VStack frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect" onTapGesture={onOpen}>
            {card}
          </VStack>
        ) : (
          <NavigationLink destination={<LibraryDetail file={file} />}>{card}</NavigationLink>
        )}
      </VStack>
  )
}

export function LibraryTab({ onClose }: { onClose: () => void }) {
  const { items, files, refresh, animateRefresh } = useFiles(listLibrary)
  const [selected, setSelected] = useState<IpaFile | null>(null)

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
        navigationDestination={IS_MAC ? {
          isPresented: selected !== null,
          onChanged: (shown: boolean) => {
            if (!shown) setSelected(null)
          },
          content: selected ? <LibraryDetail file={selected} /> : <EmptyView />,
        } : undefined}
        toolbar={{
          topBarLeading: <Button title={t("common.close")} systemImage="xmark" action={onClose} />,
        }}
      >
        {files.length === 0 ? <EmptyState systemName="tray.full" title={t("library.empty")} /> : null}
        <Section>
          <ForEach data={items} builder={(file: FileEntry) => <LibraryRow key={file.id} file={file} onRemove={file => void remove(file)} onOpen={IS_MAC ? () => setSelected(file) : undefined} />} />
        </Section>
      </List>
    </NavigationStack>
  )
}
