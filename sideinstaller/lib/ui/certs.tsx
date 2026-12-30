import { Button, HStack, ProgressView, ScrollView, Text, VStack, useEffect } from "scripting"
import { getLocale, t } from "../i18n"
import { certificateKey, certificateName, type CertRow } from "../certs"
import { certificates, useCertificates } from "./cert-manager"
import { Caption, EmptyState, FADE, Hairline, MARGIN, RISE, SETTLE, SkeletonRows, WideButton, type Palette } from "./design"

const NEUTRAL: Palette = { fill: "label", onFill: "systemBackground", text: "label" }

async function confirmRevoke(name: string): Promise<boolean> {
  return await Dialog.confirm({
    title: t("certs.revoke.title"),
    message: t("certs.revoke.message", { name }),
    confirmLabel: t("certs.revoke"),
    cancelLabel: t("button.cancel"),
  }) === true
}

function CertRowView({ row, revoking, disabled, exportable, onRevoke, onExport }: {
  row: CertRow
  revoking: boolean
  disabled: boolean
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
  ].filter(part => part.length > 0).join("  ·  ")

  return (
    <VStack
      alignment="leading"
      spacing={0}
      contentShape="rect"
      contextMenu={exportable
        ? {
          menuItems: (
            <VStack>
              <Button title={t("certs.export")} systemImage="square.and.arrow.up" action={onExport} />
            </VStack>
          ),
        }
        : undefined}
    >
      <HStack spacing={14} padding={{ vertical: 16 }} alignment="center">
        <VStack alignment="leading" spacing={5} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="body" fontWeight="semibold" lineLimit={2} multilineTextAlignment="leading">
            {named === "" ? t("certs.unnamed") : named}
          </Text>
          {details.length > 0 ? <Text font="footnote" foregroundStyle="secondaryLabel" lineLimit={1}>{details}</Text> : null}
          {certificate.serialNumber !== null && certificate.serialNumber !== ""
            ? <Caption verbatim>{certificate.serialNumber}</Caption>
            : null}
          {row.expired ? <Caption color="systemOrange">{t("certs.expired")}</Caption> : null}
        </VStack>
        <Button action={onRevoke} buttonStyle="plain" disabled={revoking || disabled}>
          {revoking
            ? <ProgressView controlSize="small" />
            : <Text font="subheadline" fontWeight="semibold" foregroundStyle="systemRed" opacity={disabled ? 0.35 : 1}>{t("certs.revoke")}</Text>}
        </Button>
      </HStack>
    </VStack>
  )
}

export function CertsPage() {
  useCertificates()
  const manager = certificates
  const busy = manager.busy
  const rows = manager.certs
  const team = manager.team
  const phase = `${manager.loaded}|${manager.working}|${rows.length}|${manager.failure !== null}`

  useEffect(() => {
    manager.autoLoad()
  }, [])

  const revoke = async (row: CertRow) => {
    const named = certificateName(row.certificate)
    if (await confirmRevoke(named === "" ? t("certs.unnamed") : named)) void manager.revoke(row)
  }

  const exportCert = async (row: CertRow) => {
    const password = await Dialog.prompt({ title: t("certs.exportPassword") })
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
    <ScrollView navigationTitle="" navigationBarTitleDisplayMode="inline">
      <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN, bottom: 40 }} animation={{ animation: SETTLE, value: phase }}>
        <Caption>{t("tool.certificates")}</Caption>
        <Text font={42} fontWeight="bold" kerning={-1.2} lineLimit={1} minScaleFactor={0.6} contentTransition="numericText" padding={{ top: 10 }}>
          {manager.loaded ? t("tool.status.certs", { count: rows.length }) : t("tool.certificates")}
        </Text>
        <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1} padding={{ top: 4, bottom: 22 }}>
          {team !== null ? t("certs.team", { name: team.name, teamId: team.teamId }) : manager.working ? " " : t("tool.status.notLoaded")}
        </Text>
        <WideButton
          title={manager.working
            ? manager.signedIn ? t("certs.refreshing") : t("certs.signingIn")
            : manager.loaded ? t("certs.refresh") : t("certs.load")}
          palette={NEUTRAL}
          busy={manager.working}
          disabled={busy}
          action={() => { void manager.load() }}
        />
        {manager.failure !== null
          ? (
            <Button action={() => manager.closeFailure()} buttonStyle="plain" transition={FADE}>
              <Text font="footnote" foregroundStyle="systemRed" multilineTextAlignment="leading" padding={{ top: 14 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                {t(manager.failure.key, manager.failure.params)}
              </Text>
            </Button>
          )
          : null}
        {rows.length === 0 && manager.working
          ? <VStack key="loading" padding={{ top: 28 }} transition={FADE}><SkeletonRows /></VStack>
          : rows.length > 0
          ? (
            <VStack key="list" spacing={0} padding={{ top: 28 }} transition={RISE}>
              <Hairline />
              {rows.map((row, index) => (
                <VStack key={certificateKey(row.certificate)} spacing={0}>
                  {index > 0 ? <Hairline /> : null}
                  <CertRowView
                    row={row}
                    revoking={manager.revoking === certificateKey(row.certificate)}
                    disabled={busy}
                    exportable={manager.canExport(row)}
                    onRevoke={() => { void revoke(row) }}
                    onExport={() => { void exportCert(row) }}
                  />
                </VStack>
              ))}
              <Hairline />
            </VStack>
          )
          : manager.loaded && !manager.working
            ? <VStack key="empty" transition={RISE}><EmptyState systemImage="checkmark.seal" title={t("certs.empty.title")} /></VStack>
            : null}
      </VStack>
    </ScrollView>
  )
}
