import { Button, HStack, Image, List, ProgressView, Section, Spacer, Text, TextField, VStack, useObservable, useEffect, type VirtualNode } from "scripting"
import {
  discoverManualPairingPort, discoverTvs, isTvIpv4, TvPairing,
  type ManualDiscoveryProgress, type TvRecord, type TvServiceInfo,
} from "../atv"
import { t } from "../i18n"
import { Hairline, NumberedSteps, WideButton, type Palette } from "./design"
import { engine } from "./engine"
import { WorkingRow } from "./list-rows"
import { RunBar } from "./run-screen"
import { removeTvRecord, saveTvRecord, useTvRecords } from "./tv-records"

const ACTION: Palette = { fill: "systemBlue", onFill: "white", text: "systemBlue" }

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
      <Text font="subheadline" foregroundStyle="secondaryLabel">{t("pairing.appleTv.pin")}</Text>
      <Text font="title2" fontWeight="bold" lineLimit={1} minScaleFactor={0.7} padding={{ top: 4 }}>{name}</Text>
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
        <WideButton title={busy ? t("pairing.appleTv.pairing") : t("pairing.appleTv.pair")} palette={ACTION} busy={busy} disabled={code.length !== 6} action={onSubmit} />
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
      <Text font="subheadline" foregroundStyle="secondaryLabel">{t("pairing.appleTv.manual")}</Text>
      <Text font="title2" fontWeight="bold" lineLimit={1} minScaleFactor={0.7} padding={{ top: 4 }}>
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
              <WideButton title={t("pairing.appleTv.pair")} palette={ACTION} disabled={!isTvIpv4(ip)} action={onSubmit} />
            </VStack>
          </>
        )
        : stage === "failed"
          ? (
            <>
              <Text font="footnote" foregroundStyle="systemRed" multilineTextAlignment="leading" padding={{ top: 14 }}>{failure}</Text>
              <VStack padding={{ top: 22 }} frame={{ maxWidth: "infinity" }}>
                <WideButton title={t("pairing.appleTv.retry")} palette={ACTION} action={onSubmit} />
              </VStack>
            </>
          )
          : (
            <VStack alignment="leading" spacing={14} padding={{ top: 20 }}>
              {scanning
                ? <ProgressView value={progress.percent / 100} total={1} progressViewStyle="linear" />
                : <ProgressView />}
              <Text font="subheadline" monospacedDigit foregroundStyle="secondaryLabel">{status}</Text>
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
    <HStack spacing={12}>
      <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="body" foregroundStyle="label" lineLimit={1}>{record.name}</Text>
        <Text font="caption" monospacedDigit foregroundStyle="secondaryLabel" lineLimit={1}>{`${record.model} · ${record.ip ?? "—"}`}</Text>
      </VStack>
      <Button action={onRemove} buttonStyle="borderless" accessibilityLabel={t("pairing.appleTv.removeConfirm")}>
        <Image systemName="trash" font="body" foregroundStyle="systemRed" />
      </Button>
    </HStack>
  )
}

function CandidateRow({ candidate, connecting, locked, onPair }: {
  candidate: TvCandidate
  connecting: boolean
  locked: boolean
  onPair: () => void
}) {
  const ready = candidate.port !== null
  return (
    <Button action={onPair} disabled={!ready || locked}>
      <HStack spacing={12} contentShape="rect">
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="body" foregroundStyle={ready ? "label" : "secondaryLabel"} lineLimit={1}>{candidate.name}</Text>
          <Text font="caption" monospacedDigit foregroundStyle="secondaryLabel" lineLimit={1}>{`${candidate.model || "Apple TV"} · ${candidate.ip}`}</Text>
          {ready ? null : <Text font="caption" foregroundStyle="systemOrange">{t("pairing.appleTv.notPairing")}</Text>}
        </VStack>
        <Spacer minLength={0} />
        {connecting
          ? <ProgressView controlSize="small" />
          : ready ? <Text foregroundStyle="systemBlue">{t("pairing.appleTv.pair")}</Text> : null}
      </HStack>
    </Button>
  )
}

export function AppleTvPage({ onPaired }: { onPaired: (record: TvRecord) => void }) {
  return <AppleTvList title={t("pairing.segment.appleTv")} onPaired={onPaired} />
}

export interface TvSections {
  sections: VirtualNode
  sheet: { isPresented: boolean, onChanged: (open: boolean) => void, content: VirtualNode }
}

export function useTvSections(onPaired?: (record: TvRecord) => void): TvSections {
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

  return {
    sheet: {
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
    },
    sections: (
      <>
        {records.length > 0
          ? (
            <Section header={<Text>{t("pairing.appleTv.paired")}</Text>}>
              {records.map(record => <TvRow key={record.udid} record={record} onRemove={() => { void remove(record) }} />)}
            </Section>
          )
          : null}
        {needsPairingSteps(records.length, found)
          ? (
            <Section>
              <VStack alignment="leading" padding={{ vertical: 6 }}>
                <NumberedSteps text={t("pairing.appleTv.steps")} />
              </VStack>
            </Section>
          )
          : null}
        <Section>
          {scanning.value === true
            ? <WorkingRow title={t("pairing.appleTv.scanning")} />
            : <Button title={t("pairing.appleTv.scan")} systemImage="magnifyingglass" action={() => { void scan() }} disabled={busy !== null} />}
          <Button title={t("pairing.appleTv.manual")} systemImage="keyboard" action={openManual} disabled={busy !== null || scanning.value === true} />
          {failure.value !== undefined && failure.value.length > 0
            ? <Text font="subheadline" foregroundStyle="systemRed" multilineTextAlignment="leading">{failure.value}</Text>
            : null}
          {found !== null && found.length === 0
            ? <Text foregroundStyle="secondaryLabel">{t("pairing.appleTv.noneFound")}</Text>
            : null}
        </Section>
        {found !== null && found.length > 0
          ? (
            <Section>
              {found.map(candidate => (
                <CandidateRow
                  key={candidate.ip}
                  candidate={candidate}
                  connecting={busy === candidate.ip}
                  locked={busy !== null}
                  onPair={() => { void startPairing(candidate) }}
                />
              ))}
            </Section>
          )
          : null}
      </>
    ),
  }
}

export function AppleTvList({ title, onPaired }: {
  title: string
  onPaired?: (record: TvRecord) => void
}) {
  const tv = useTvSections(onPaired)
  return (
    <List
      navigationTitle={title}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      safeAreaInset={{ bottom: { content: <RunBar /> } }}
      sheet={tv.sheet}
    >
      {tv.sections}
    </List>
  )
}
