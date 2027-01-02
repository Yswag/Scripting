import { Button, Group, HStack, List, ProgressView, Section, Text, Toolbar, ToolbarItem, VStack, useEffect } from "scripting"
import { getLocale, t } from "../i18n"
import { certificateKey, certificateName, type CertRow } from "../certs"
import { certificates, useCertificates } from "./cert-manager"
import { Caption } from "./design"
import { FailureSection, WorkingRow } from "./list-rows"
import { RunBar } from "./run-screen"

async function confirmRevoke(name: string): Promise<boolean> {
  return await Dialog.confirm({
    title: t("certs.revoke.title"),
    message: t("certs.revoke.message", { name }),
    confirmLabel: t("certs.revoke"),
    cancelLabel: t("button.cancel"),
  }) === true
}

function CertRowView({ row, revoking, locked, exportable, onRevoke, onExport }: {
  row: CertRow
  revoking: boolean
  locked: boolean
  exportable: boolean
  onRevoke: () => void
  onExport: () => void
}) {
  const certificate = row.certificate
  const named = certificateName(certificate)
  const expiry = certificate.expirationDate
  const details = [
    certificate.machineName ?? "",
    expiry === null ? "" : t("certs.expires", { date: expiry.toLocaleDateString(getLocale(), { dateStyle: "medium" }) }),
  ].filter(part => part.length > 0).join(" · ")

  return (
    <HStack
      spacing={12}
      padding={{ vertical: 2 }}
      contentShape="rect"
      contextMenu={{
        menuItems: (
          <Group>
            {exportable
              ? <Button title={t("certs.export")} systemImage="square.and.arrow.up" action={onExport} disabled={locked} />
              : null}
            <Button title={t("certs.revoke")} systemImage="trash" role="destructive" action={onRevoke} disabled={locked} />
          </Group>
        ),
      }}
    >
      <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="body" lineLimit={2} multilineTextAlignment="leading">{named === "" ? t("certs.unnamed") : named}</Text>
        {details.length > 0 ? <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>{details}</Text> : null}
        {certificate.serialNumber !== null && certificate.serialNumber !== ""
          ? <Caption verbatim>{certificate.serialNumber}</Caption>
          : null}
        {row.expired ? <Text font="caption" fontWeight="semibold" foregroundStyle="systemOrange">{t("certs.expired")}</Text> : null}
      </VStack>
      {revoking
        ? <ProgressView controlSize="small" />
        : (
          <Button action={onRevoke} buttonStyle="borderless" disabled={locked}>
            <Text font="subheadline" fontWeight="semibold" foregroundStyle="systemRed" opacity={locked ? 0.35 : 1}>{t("certs.revoke")}</Text>
          </Button>
        )}
    </HStack>
  )
}

export function CertsPage() {
  useCertificates()
  const manager = certificates
  const busy = manager.busy
  const rows = manager.certs
  const team = manager.team

  useEffect(() => {
    manager.autoLoad()
  }, [])

  const revoke = async (row: CertRow) => {
    const named = certificateName(row.certificate)
    if (await confirmRevoke(named === "" ? t("certs.unnamed") : named)) void manager.revoke(row)
  }

  const exportCert = async (row: CertRow) => {
    const password = await Dialog.prompt({
      title: t("certs.exportPassword"),
      obscureText: true,
      keyboardType: "asciiCapable",
    })
    if (password === null) return
    const choice = await Dialog.actionSheet({
      title: t("certs.exportProfile.title"),
      actions: [{ label: t("certs.exportProfile.only") }, { label: t("certs.exportProfile.include") }],
    })
    if (typeof choice !== "number" || choice < 0 || choice > 1) return
    let appIdId: string | null = null
    if (choice === 1) {
      const apps = await manager.appIdChoices()
      if (apps === null) return
      if (apps.length === 0) {
        await Dialog.alert(t("certs.exportNoAppIds"))
        return
      }
      if (apps.length === 1) appIdId = apps[0].appIdId
      else {
        const picked = await Dialog.actionSheet({
          title: t("certs.exportAppId"),
          actions: apps.map(app => ({ label: app.name === "" ? app.identifier : `${app.name} · ${app.identifier}` })),
        })
        if (typeof picked !== "number" || picked < 0 || picked >= apps.length) return
        appIdId = apps[picked].appIdId
      }
    }
    const output = await manager.exportCertificate(row, password, appIdId)
    if (output === null) return
    try {
      const data = Data.fromUint8Array(output.p12)
      if (data === null) throw new Error("Could not encode certificate")
      const files = [{ data, name: output.fileName }]
      if (output.profile !== null) {
        const profileData = Data.fromUint8Array(output.profile.bytes)
        if (profileData === null) throw new Error("Could not encode profile")
        files.push({ data: profileData, name: output.profile.fileName })
      }
      await DocumentPicker.exportFiles({ files })
      await Dialog.alert(t("certs.exported", {
        name: certificateName(row.certificate),
        password: output.password,
      }))
    } catch (error) {
      await Dialog.alert(t("certs.exportFailed", { message: error instanceof Error ? error.message : String(error) }))
    }
  }

  return (
    <List
      navigationTitle={t("tool.certificates")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarTrailing">
            {manager.working
              ? <ProgressView />
              : <Button title={t("certs.refresh")} systemImage="arrow.clockwise" action={() => { void manager.load() }} disabled={busy} />}
          </ToolbarItem>
        </Toolbar>
      }
    >
      {manager.failure !== null
        ? <FailureSection message={t(manager.failure.key, manager.failure.params)} onClose={() => manager.closeFailure()} />
        : null}
      <Section header={team !== null ? <Text textCase={null}>{t("certs.team", { name: team.name, teamId: team.teamId })}</Text> : undefined}>
        {rows.length > 0
          ? rows.map(row => (
            <CertRowView
              key={certificateKey(row.certificate)}
              row={row}
              revoking={manager.revoking === certificateKey(row.certificate)}
              locked={busy}
              exportable={manager.canExport(row)}
              onRevoke={() => { void revoke(row) }}
              onExport={() => { void exportCert(row) }}
            />
          ))
          : manager.working
            ? <WorkingRow title={t(manager.signedIn ? "certs.refreshing" : "certs.signingIn")} />
            : manager.loaded
              ? <Text foregroundStyle="secondaryLabel">{t("certs.empty.title")}</Text>
              : <Button title={t("certs.load")} action={() => { void manager.load() }} disabled={busy} />}
      </Section>
    </List>
  )
}
