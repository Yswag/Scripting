import { Button, HStack, Image, ProgressView, ScrollView, Spacer, Text, TextField, VStack, useObservable, useEffect } from "scripting"
import {
  discoverManualPairingPort, discoverTvs, isTvIpv4, TvPairing,
  type ManualDiscoveryProgress, type TvRecord, type TvServiceInfo,
} from "../atv"
import { t } from "../i18n"
import { Caption, Hairline, MARGIN, NumberedSteps, WideButton, type Palette } from "./design"
import { engine } from "./engine"
import { removeTvRecord, saveTvRecord, useTvRecords } from "./tv-records"

const NEUTRAL: Palette = { fill: "label", onFill: "systemBackground", text: "label" }

export interface TvCandidate {
  ip: string
  name: string
  model: string
  port: number | null
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function candidatesOf(services: TvServiceInfo[]): TvCandidate[] {
  const byIp = new Map<string, { ip: string, name: string, model: string, port: number | null }>()
  for (const service of services) {
    const current = byIp.get(service.ip) ?? { ip: service.ip, name: "", model: "", port: null }
    const pairing = service.kind === "manual"
    if (pairing && service.port > 0) current.port = service.port
    if (service.name.length > 0 && (pairing || current.name.length === 0)) current.name = service.name
    if (service.model.length > 0 && (pairing || current.model.length === 0)) current.model = service.model
    byIp.set(service.ip, current)
  }
  return [...byIp.values()].map(candidate => ({ ...candidate, name: candidate.name || candidate.ip }))
}

export function needsPairingSteps(pairedCount: number, found: TvCandidate[] | null): boolean {
  if (pairedCount === 0) return true
  return found !== null && !found.some(candidate => candidate.port !== null)
}

function PinSheet({ name, code, busy, onCode, onSubmit, onCancel }: {
  name: string
  code: string
  busy: boolean
  onCode: (value: string) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  return (
    <VStack alignment="leading" spacing={0} padding={{ horizontal: 24, top: 32, bottom: 24 }} presentationDetents={["medium", "large"]} presentationDragIndicator="visible" frame={{ maxWidth: "infinity" }}>
      <Caption>{t("pairing.appleTv.pin")}</Caption>
      <Text font={34} fontWeight="bold" kerning={-0.8} lineLimit={1} minScaleFactor={0.6} padding={{ top: 8 }}>{name}</Text>
      <TextField
        title=""
        value={code}
        prompt="••••••"
        keyboardType="numberPad"
        font={40}
        fontDesign="monospaced"
        monospacedDigit
        kerning={8}
        autofocus
        padding={{ top: 18 }}
        onChanged={(value: string) => onCode(value.replace(/[^0-9]/g, "").slice(0, 6))}
      />
      <Hairline />
      <VStack padding={{ top: 22 }} frame={{ maxWidth: "infinity" }}>
        <WideButton title={busy ? t("pairing.appleTv.pairing") : t("pairing.appleTv.pair")} palette={NEUTRAL} busy={busy} disabled={code.length !== 6} action={onSubmit} />
      </VStack>
      <Button action={onCancel} buttonStyle="plain" disabled={busy}>
        <Text font="body" fontWeight="semibold" foregroundStyle="systemRed" frame={{ maxWidth: "infinity" }} padding={{ vertical: 14 }}>
          {t("button.cancel")}
        </Text>
      </Button>
    </VStack>
  )
}

type ManualStage = "input" | "searching" | "connecting" | "failed"

export function ManualSheet({ ip, stage, failure, progress, onIp, onSubmit, onCancel }: {
  ip: string
  stage: ManualStage
  failure: string
  progress: ManualDiscoveryProgress
  onIp: (value: string) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  const status = stage === "searching"
    ? progress.stage === "mdns"
      ? t("pairing.appleTv.searching.mdns")
      : progress.stage === "probing"
        ? t("pairing.appleTv.searching.probing")
        : t("pairing.appleTv.searching.scan", { percent: progress.percent })
    : stage === "connecting" ? t("pairing.appleTv.pairing") : ""
  const scanning = stage === "searching" && progress.stage === "scanning"
  return (
    <VStack alignment="leading" spacing={0} padding={{ horizontal: 24, top: 32, bottom: 24 }} presentationDetents={["medium", "large"]} presentationDragIndicator="visible" frame={{ maxWidth: "infinity" }}>
      <Caption>{t("pairing.appleTv.manual")}</Caption>
      <Text font={34} fontWeight="bold" kerning={-0.8} lineLimit={1} minScaleFactor={0.6} padding={{ top: 8 }}>
        {stage === "input" ? t("pairing.appleTv.ip") : ip}
      </Text>
      {stage === "input"
        ? (
          <>
            <TextField
              title=""
              value={ip}
              keyboardType="numbersAndPunctuation"
              font={34}
              fontDesign="monospaced"
              autofocus
              padding={{ top: 18 }}
              onChanged={(value: string) => onIp(value.replace(/[^0-9.]/g, ""))}
            />
            <Hairline />
            <VStack padding={{ top: 22 }} frame={{ maxWidth: "infinity" }}>
              <WideButton title={t("pairing.appleTv.pair")} palette={NEUTRAL} disabled={!isTvIpv4(ip)} action={onSubmit} />
            </VStack>
          </>
        )
        : stage === "failed"
          ? (
            <>
              <Text font="footnote" foregroundStyle="systemRed" multilineTextAlignment="leading" padding={{ top: 14 }}>{failure}</Text>
              <VStack padding={{ top: 22 }} frame={{ maxWidth: "infinity" }}>
                <WideButton title={t("pairing.appleTv.retry")} palette={NEUTRAL} action={onSubmit} />
              </VStack>
            </>
          )
          : (
            <VStack alignment="leading" spacing={14} padding={{ top: 20 }}>
              {scanning
                ? <ProgressView value={progress.percent / 100} total={1} progressViewStyle="linear" />
                : <ProgressView />}
              <Caption>{status}</Caption>
            </VStack>
          )}
      <Button action={onCancel} buttonStyle="plain">
        <Text font="body" fontWeight="semibold" foregroundStyle="systemRed" frame={{ maxWidth: "infinity" }} padding={{ vertical: 14 }}>
          {t("button.cancel")}
        </Text>
      </Button>
    </VStack>
  )
}

function TvRow({ record, onRemove }: { record: TvRecord, onRemove: () => void }) {
  return (
    <HStack alignment="center" spacing={12} padding={{ vertical: 16 }}>
      <VStack alignment="leading" spacing={5}>
        <Text font={24} fontWeight="semibold" kerning={-0.5} foregroundStyle="label" lineLimit={1}>{record.name}</Text>
        <Caption verbatim>{`${record.model} · ${record.ip ?? "—"} · ${record.udid.slice(-6)}`}</Caption>
      </VStack>
      <Spacer />
      <Button action={onRemove} buttonStyle="plain">
        <Image systemName="trash" font="body" foregroundStyle="tertiaryLabel" frame={{ width: 36, height: 36 }} contentShape="rect" />
      </Button>
    </HStack>
  )
}

export function AppleTvPage({ onPaired }: { onPaired: (record: TvRecord) => void }) {
  return (
    <ScrollView navigationTitle="" navigationBarTitleDisplayMode="inline">
      <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN, bottom: 40 }}>
        <AppleTvSection onPaired={onPaired} />
      </VStack>
    </ScrollView>
  )
}

export function AppleTvSection({ onPaired }: { onPaired?: (record: TvRecord) => void }) {
  const records = useTvRecords()
  const discovered = useObservable<TvCandidate[] | null>(null)
  const scanning = useObservable(false)
  const busyIp = useObservable<string | null>(null)
  const failure = useObservable("")
  const pinTarget = useObservable<TvCandidate | null>(null)
  const pinCode = useObservable("")
  const submitting = useObservable(false)
  const session = useObservable<TvPairing | null>(null)
  const manualOpen = useObservable(false)
  const manualIp = useObservable("")
  const manualStage = useObservable<ManualStage>("input")
  const manualFailure = useObservable("")
  const manualProgress = useObservable<ManualDiscoveryProgress>({ stage: "mdns", percent: 0 })
  const manualToken = useObservable(0)

  useEffect(() => () => {
    session.value?.close()
    session.setValue(null)
  }, [])

  const found = discovered.value ?? null
  const busy = busyIp.value ?? null
  const target = pinTarget.value ?? null
  const manualShown = manualOpen.value === true

  const scan = async () => {
    if (scanning.value === true) return
    scanning.setValue(true)
    failure.setValue("")
    try {
      const result = await discoverTvs(1200)
      discovered.setValue(candidatesOf(result.devices))
    } catch (error) {
      failure.setValue(messageOf(error))
    } finally {
      scanning.setValue(false)
    }
  }

  const openPairing = async (candidate: TvCandidate): Promise<TvPairing> => {
    busyIp.setValue(candidate.ip)
    try {
      return await TvPairing.start({ ip: candidate.ip, port: candidate.port ?? 0, manual: true })
    } finally {
      busyIp.setValue(null)
    }
  }

  const startPairing = async (candidate: TvCandidate) => {
    if (candidate.port === null || busy !== null) return
    failure.setValue("")
    try {
      const client = await openPairing(candidate)
      session.setValue(client)
      pinCode.setValue("")
      pinTarget.setValue(candidate)
    } catch (error) {
      failure.setValue(t("pairing.appleTv.failed", { message: messageOf(error) }))
    }
  }

  const openManual = () => {
    if (busy !== null) return
    manualIp.setValue("")
    manualStage.setValue("input")
    manualFailure.setValue("")
    manualOpen.setValue(true)
  }

  const closeManual = () => {
    manualToken.setValue((manualToken.value ?? 0) + 1)
    manualOpen.setValue(false)
    manualStage.setValue("input")
    manualFailure.setValue("")
    manualIp.setValue("")
  }

  const searchManual = async () => {
    const ip = (manualIp.value ?? "").trim()
    if (!isTvIpv4(ip)) return
    const token = (manualToken.value ?? 0) + 1
    manualToken.setValue(token)
    manualStage.setValue("searching")
    manualFailure.setValue("")
    manualProgress.setValue({ stage: "mdns", percent: 0 })
    const result = await discoverManualPairingPort(ip, {
      onProgress: update => { if (manualToken.value === token) manualProgress.setValue(update) },
      isCancelled: () => manualToken.value !== token,
    })
    if (manualToken.value !== token || result.kind === "cancelled") return
    if (result.kind === "unreachable") {
      manualStage.setValue("failed")
      manualFailure.setValue(t("pairing.appleTv.unreachable"))
      return
    }
    if (result.kind === "refused") {
      manualStage.setValue("failed")
      manualFailure.setValue(t("install.tvRefused", { ip }))
      return
    }
    if (result.kind === "notFound") {
      manualStage.setValue("failed")
      manualFailure.setValue(t("pairing.appleTv.portNotFound"))
      return
    }
    const peer = result.probe.peer
    const candidate: TvCandidate = {
      ip,
      name: peer?.name ?? peer?.deviceName ?? ip,
      model: peer?.model ?? "",
      port: result.port,
    }
    manualStage.setValue("connecting")
    try {
      const client = await openPairing(candidate)
      if (manualToken.value !== token) {
        client.close()
        return
      }
      session.setValue(client)
      pinCode.setValue("")
      pinTarget.setValue(candidate)
      manualOpen.setValue(false)
      manualStage.setValue("input")
      manualIp.setValue("")
    } catch (error) {
      if (manualToken.value !== token) return
      manualStage.setValue("failed")
      manualFailure.setValue(t("pairing.appleTv.failed", { message: messageOf(error) }))
    }
  }

  const submitPin = async () => {
    const client = session.value ?? null
    const candidate = pinTarget.value ?? null
    const code = (pinCode.value ?? "").trim()
    if (client === null || candidate === null || !/^[0-9]{6}$/.test(code) || submitting.value === true) return
    submitting.setValue(true)
    try {
      const record = await client.finish(code)
      saveTvRecord(record)
      session.setValue(null)
      pinTarget.setValue(null)
      discovered.setValue(null)
      onPaired?.(record)
    } catch (error) {
      session.setValue(null)
      pinTarget.setValue(null)
      failure.setValue(t("pairing.appleTv.failed", { message: messageOf(error) }))
    } finally {
      submitting.setValue(false)
    }
  }

  const cancelPin = () => {
    if (submitting.value === true) return
    session.value?.close()
    session.setValue(null)
    pinTarget.setValue(null)
  }

  const remove = async (record: TvRecord) => {
    const confirmed = await Dialog.confirm({
      title: t("pairing.appleTv.removeTitle"),
      message: t("pairing.appleTv.removeMessage", { name: record.name }),
      confirmLabel: t("pairing.appleTv.removeConfirm"),
    })
    if (!confirmed) return
    removeTvRecord(record.udid)
    if (engine.tvTargetUdid === record.udid) engine.setTvTargetUdid(null)
  }

  return (
    <VStack
      alignment="leading"
      spacing={0}
      frame={{ maxWidth: "infinity" }}
      sheet={{
        isPresented: target !== null || manualShown,
        onChanged: (open: boolean) => {
          if (open) return
          if (target !== null) cancelPin()
          if (manualShown) closeManual()
        },
        content: target !== null
          ? (
            <PinSheet
              name={target.name}
              code={pinCode.value ?? ""}
              busy={submitting.value === true}
              onCode={value => pinCode.setValue(value)}
              onSubmit={() => { void submitPin() }}
              onCancel={cancelPin}
            />
          )
          : (
            <ManualSheet
              ip={manualIp.value ?? ""}
              stage={manualStage.value ?? "input"}
              failure={manualFailure.value ?? ""}
              progress={manualProgress.value ?? { stage: "mdns", percent: 0 }}
              onIp={value => manualIp.setValue(value)}
              onSubmit={() => { void searchManual() }}
              onCancel={closeManual}
            />
          ),
      }}
    >
      <Text font={42} fontWeight="bold" kerning={-1.2} lineLimit={1}>
        {"Apple TV"}
      </Text>
      <Text font={42} fontWeight="bold" kerning={-1.2} lineLimit={1} minScaleFactor={0.6} foregroundStyle={records.length > 0 ? "tertiaryLabel" : "systemOrange"} padding={{ bottom: 16 }}>
        {t(records.length > 0 ? "pairing.appleTv.paired" : "pairing.appleTv.none")}
      </Text>
      {records.length > 0
        ? (
          <VStack spacing={0} frame={{ maxWidth: "infinity" }}>
            <Hairline />
            {records.map((record, index) => (
              <VStack key={record.udid} spacing={0}>
                {index > 0 ? <Hairline /> : null}
                <TvRow record={record} onRemove={() => { void remove(record) }} />
              </VStack>
            ))}
            <Hairline />
          </VStack>
        )
        : null}
      {needsPairingSteps(records.length, found)
        ? (
          <VStack alignment="leading" padding={{ top: records.length > 0 ? 26 : 6, bottom: records.length > 0 ? 0 : 26 }}>
            <NumberedSteps text={t("pairing.appleTv.steps")} />
          </VStack>
        )
        : null}
      <VStack padding={{ top: records.length > 0 ? 26 : 0 }} frame={{ maxWidth: "infinity" }}>
        <WideButton
          title={scanning.value === true ? t("pairing.appleTv.scanning") : t("pairing.appleTv.scan")}
          palette={NEUTRAL}
          busy={scanning.value === true}
          disabled={busy !== null}
          action={() => { void scan() }}
        />
      </VStack>
      <VStack padding={{ top: 6 }} frame={{ maxWidth: "infinity" }}>
        <Button action={openManual} buttonStyle="plain" disabled={busy !== null || scanning.value === true}>
          <HStack spacing={14} padding={{ vertical: 14 }} contentShape="rect" opacity={busy !== null ? 0.35 : 1}>
            <Image systemName="keyboard" font="body" fontWeight="medium" foregroundStyle="secondaryLabel" frame={{ width: 24 }} />
            <Text font="body" foregroundStyle="label">{t("pairing.appleTv.manual")}</Text>
            <Spacer />
          </HStack>
        </Button>
      </VStack>
      {failure.value !== undefined && failure.value.length > 0
        ? <Text font="footnote" foregroundStyle="systemRed" multilineTextAlignment="leading" padding={{ top: 14 }}>{failure.value}</Text>
        : null}
      {found === null
        ? null
        : found.length === 0
          ? <Text font="footnote" foregroundStyle="secondaryLabel" padding={{ top: 14 }}>{t("pairing.appleTv.noneFound")}</Text>
          : (
            <VStack spacing={0} padding={{ top: 22 }} frame={{ maxWidth: "infinity" }}>
              <Hairline />
              {found.map((candidate, index) => (
                <VStack key={candidate.ip} spacing={0}>
                  {index > 0 ? <Hairline /> : null}
                  <Button
                    action={() => { void startPairing(candidate) }}
                    buttonStyle="plain"
                    disabled={candidate.port === null || busy !== null}
                  >
                    <HStack alignment="center" spacing={12} padding={{ vertical: 16 }} contentShape="rect" opacity={candidate.port === null ? 0.45 : 1}>
                      <VStack alignment="leading" spacing={5}>
                        <Text font={24} fontWeight="semibold" kerning={-0.5} foregroundStyle="label" lineLimit={1}>{candidate.name}</Text>
                        <Caption verbatim>{`${candidate.model || "Apple TV"} · ${candidate.ip}`}</Caption>
                        {candidate.port === null
                          ? <Caption color="systemOrange">{t("pairing.appleTv.notPairing")}</Caption>
                          : null}
                      </VStack>
                      <Spacer />
                      {busy === candidate.ip
                        ? <ProgressView controlSize="small" />
                        : candidate.port === null
                          ? null
                          : <Image systemName="arrow.up.right" font="body" fontWeight="medium" foregroundStyle="tertiaryLabel" />}
                    </HStack>
                  </Button>
                </VStack>
              ))}
              <Hairline />
            </VStack>
          )}
    </VStack>
  )
}
