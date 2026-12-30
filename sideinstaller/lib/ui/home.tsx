import {
  Button, Divider, HStack, Image, Menu, Navigation, NavigationStack, Picker, Rectangle, RoundedRectangle, ScrollView, Spacer, Text,
  TextField, Toggle, Toolbar, ToolbarItem, VStack, ZStack, useEffect, useObservable,
  type Color,
} from "scripting"
import { reflectionSnapshot, type ReflectionSnapshot, type StepDefinition } from "../engine"
import { probeTvLink, type TvLinkState, type TvRecord } from "../atv"
import {
  INSTALL_SOURCES, RELEASE_CHANNELS, channelName, displayName as buildName, versionMenuTitle, versionTitle,
  type InstallSource, type ReleaseChannel,
} from "../builds"
import { t, type TranslationKey } from "../i18n"
import { isValidBundleIdentifier } from "../util"
import { AppIcon, Caption, Hairline, MARGIN, Readout, WideButton, usePalette, type ReadoutCell } from "./design"
import { AppIdsSheet } from "./app-ids"
import { BUILD_LOOK } from "./app-icons"
import { AppleTvPage } from "./apple-tv"
import { engine, milestoneDismissed, useLiveTick, useProgressTick } from "./engine"
import { ImportPlate } from "./import-plate"
import { PLATE_ICON, Plate, PlateCornerLabel } from "./plate"
import { STAGE_LABEL, currentStepOf, installIdentity as identity, runProgress, stoppedStepOf } from "./stage"
import { useTvRecords } from "./tv-records"

const SWAP = Animation.smooth({ duration: 0.45 })

const STAGE_IN = Transition.opacity().combined(Transition.scale(0.96, { x: 0.5, y: 0 }))

const SETTLE = Transition.opacity().combined(Transition.move("bottom"))

function RunStage({ onClose }: { onClose: () => void }) {
  useLiveTick()
  useProgressTick()
  const neutral = usePalette(undefined)
  const who = identity()
  const palette = usePalette(who.tint)
  const steps = engine.steps
  const total = steps.length
  const done = engine.doneCount
  const running = engine.isRunning
  const current = currentStepOf(steps)
  const live = engine.stateOf(current.id) === "running" ? engine.progressOf(current.id) : null
  const fraction = runProgress()
  const stopped = stoppedStepOf(steps)
  const finished = total > 0 && done === total
  const accent: Color = stopped !== null ? "systemRed" : palette.fill
  const detail = stopped !== null
    ? engine.detailOf(stopped.id)
    : finished
      ? t("install.finished")
      : live !== null ? t(live.key, live.params) : engine.titleOf(current)
  const ring = 168
  const phase = `${running}|${finished}|${stopped?.id ?? ""}`

  return (
    <VStack spacing={0} frame={{ maxWidth: "infinity" }} animation={{ animation: SWAP, value: phase }}>
      <ZStack frame={{ width: ring, height: ring }}>
        <RoundedRectangle cornerRadius={ring * 0.24} style="continuous" stroke={{ shapeStyle: "quaternaryLabel", strokeStyle: { lineWidth: 4 } }} />
        <RoundedRectangle
          cornerRadius={ring * 0.24}
          style="continuous"
          trim={{ from: 0, to: fraction }}
          stroke={{ shapeStyle: accent, strokeStyle: { lineWidth: 4, lineCap: "round" } }}
          rotationEffect={90}
          animation={{ animation: Animation.easeOut(0.3), value: fraction }}
        />
        <AppIcon url={who.iconURL} file={who.iconFile} name={who.name} size={132} saturation={stopped !== null ? 0 : Math.max(fraction, 0.05)} />
      </ZStack>
      <HStack alignment="firstTextBaseline" spacing={2} padding={{ top: 26 }}>
        <Text font={76} fontWeight="thin" monospacedDigit kerning={-2} contentTransition="numericText" foregroundStyle={stopped !== null ? "systemRed" : "label"}>
          {`${Math.round(fraction * 100)}`}
        </Text>
        <Text font="title2" fontWeight="light" foregroundStyle="secondaryLabel">%</Text>
      </HStack>
      <Text font="headline" lineLimit={1} padding={{ top: 2 }}>{who.name}</Text>
      <Text font="subheadline" foregroundStyle={stopped !== null ? "systemRed" : "secondaryLabel"} monospacedDigit multilineTextAlignment="center" lineLimit={4} padding={{ top: 4, horizontal: 8 }}>
        {detail}
      </Text>
      <HStack spacing={6} padding={{ top: 28 }}>
        {steps.map(step => {
          const state = engine.stateOf(step.id)
          const bar: Color = state === "done" ? "label"
            : state === "running" ? accent
              : state === "failed" || state === "blocked" ? "systemRed"
                : "quaternaryLabel"
          const label = STAGE_LABEL[step.id] !== undefined ? t(STAGE_LABEL[step.id]) : engine.titleOf(step)
          return (
            <VStack key={step.id} alignment="leading" spacing={8} frame={{ maxWidth: "infinity" }}>
              <Rectangle fill={bar} frame={{ height: 3 }} clipShape="capsule" />
              <Caption color={state === "pending" || state === "skipped" ? "tertiaryLabel" : state === "failed" || state === "blocked" ? "systemRed" : "label"}>
                {label}
              </Caption>
            </VStack>
          )
        })}
      </HStack>
      {running
        ? null
        : finished
          ? (
            <VStack key="done" padding={{ top: 28 }} frame={{ maxWidth: "infinity" }} transition={SETTLE}>
              <WideButton title={t("button.done")} palette={neutral} action={onClose} />
            </VStack>
          )
          : (
            <HStack key="retry" spacing={12} padding={{ top: 28 }} transition={SETTLE}>
              <WideButton title={t("home.retry")} palette={neutral} action={() => { void engine.runAll() }} />
              <Button action={onClose} buttonStyle="plain">
                <Text font="body" fontWeight="semibold" foregroundStyle="secondaryLabel" padding={{ horizontal: 18, vertical: 14 }}>{t("button.close")}</Text>
              </Button>
            </HStack>
          )}
    </VStack>
  )
}

function directLinkKey(link: ReflectionSnapshot): TranslationKey {
  if (link.state === "active") return "home.link.direct"
  if (link.state === "noService") return "home.link.rejected"
  if (link.state !== "off") return "home.link.unknown"
  if (!link.hasRecord) return "home.link.notImported"
  return link.hasInterface ? "home.link.unreachable" : "home.link.needsInterface"
}

function linkKey(link: ReflectionSnapshot): TranslationKey {
  if (link.mode === "lockdown") return directLinkKey(link)
  switch (link.state) {
    case "active": return "home.link.active"
    case "connecting": return "home.link.connecting"
    case "noService": return "home.link.noService"
    case "off": return "home.link.off"
    default: return "home.link.unknown"
  }
}

function heroStatus(link: ReflectionSnapshot): { key: TranslationKey, color: Color } {
  if (stoppedStepOf(engine.steps) !== null) return { key: "home.status.attention", color: "systemOrange" }
  if (engine.activeSigner === null) return { key: "home.status.signedOut", color: "systemOrange" }
  if (link.mode === "lockdown") {
    const key = directLinkKey(link)
    if (key === "home.link.rejected" || key === "home.link.notImported" || key === "home.link.needsInterface") {
      return { key, color: "systemOrange" }
    }
  }
  if (link.state === "off") return { key: "home.status.offline", color: "systemRed" }
  if (link.state === "noService") return { key: "home.status.waiting", color: "systemOrange" }
  if (link.state === "connecting") return { key: "home.status.connecting", color: "tertiaryLabel" }
  if (link.state === "unknown") return { key: "home.status.checking", color: "tertiaryLabel" }
  return { key: "home.status.ready", color: "tertiaryLabel" }
}

function tvLinkKey(state: TvLinkState | "checking"): TranslationKey {
  if (state === "active") return "home.status.ready"
  if (state === "off") return "home.status.offline"
  if (state === "checking") return "home.status.checking"
  return "home.link.unknown"
}

function tvHeroStatus(state: TvLinkState | "checking"): { key: TranslationKey, color: Color } {
  if (stoppedStepOf(engine.steps) !== null) return { key: "home.status.attention", color: "systemOrange" }
  if (engine.activeSigner === null) return { key: "home.status.signedOut", color: "systemOrange" }
  if (state === "off") return { key: "home.status.offline", color: "systemRed" }
  return { key: tvLinkKey(state), color: "tertiaryLabel" }
}

export function LinkStatus({ link, tv }: { link: ReflectionSnapshot, tv: TvLinkState | "checking" | null }) {
  const warn = tv === null ? link.state === "off" || link.state === "noService" : tv === "off"
  return <Caption color={warn ? "systemOrange" : "tertiaryLabel"}>{t(tv === null ? linkKey(link) : "home.link.direct")}</Caption>
}

function readoutCells(onSettings: () => void, onAppIds: () => void): ReadoutCell[] {
  const custom = engine.activeCustomCertificate
  if (custom !== null) {
    return [
      { label: t("home.cell.signer"), value: custom.name, warn: false, fills: true, action: onSettings },
      { label: t("home.cell.appIds"), value: t("home.quota.unlimited"), warn: false },
    ]
  }
  const account = engine.savedAccount
  const quota = engine.appIdQuota
  const used = quota?.used ?? engine.activeAccountAppsCount
  const limit = quota?.total ?? 3
  return [
    { label: t("home.cell.account"), value: account ?? t("home.notSignedIn"), warn: account === null, fills: true, action: onSettings },
    {
      label: t("home.cell.appIds"),
      value: `${used} / ${limit}`,
      warn: used >= limit,
      action: account === null ? undefined : onAppIds,
    },
  ]
}

function VersionMenu({ source, disabled }: { source: InstallSource, disabled: boolean }) {
  useLiveTick()
  const channel = engine.releaseChannel
  const catalog = engine.catalogOf(source)
  const latest = catalog?.latest[channel]
  const others = catalog?.others[channel] ?? []
  const picked = engine.pickedTagFor(source)
  const shown = picked === undefined
    ? latest
    : others.find(version => version.tag === picked) ?? (latest?.tag === picked ? latest : undefined)
  if (catalog === undefined) {
    const loading = engine.catalogLoading === source
    return (
      <Button action={() => { void engine.loadCatalog(source, true) }} buttonStyle="plain" disabled={loading}>
        <PlateCornerLabel title={loading ? "···" : "—"} systemImage={loading ? undefined : "arrow.clockwise"} />
      </Button>
    )
  }
  const label = shown !== undefined ? versionTitle(shown) : picked ?? "—"

  return (
    <Menu
      disabled={disabled}
      label={<PlateCornerLabel title={label} systemImage="chevron.down" strong={picked !== undefined} />}
    >
      <Picker
        key={`${source}|${channel}|${others.length}|${latest?.tag ?? ""}`}
        title={t("install.version.title", { name: buildName(source) })}
        value={picked ?? ""}
        onChanged={(value: unknown) => {
          const tag = String(value)
          engine.setInstallSource(source)
          engine.setPickedTag(tag.length === 0 ? undefined : tag)
        }}
      >
        <Text tag="">
          {latest === undefined ? t("install.version.latest") : t("install.version.latestWith", { version: versionTitle(latest) })}
        </Text>
        {others.map(version => <Text key={version.tag} tag={version.tag}>{versionMenuTitle(version)}</Text>)}
      </Picker>
    </Menu>
  )
}

function BuildPlate({ source, disabled, onRun }: { source: InstallSource, disabled: boolean, onRun: () => void }) {
  useLiveTick()
  const look = BUILD_LOOK[source]
  const palette = usePalette(look.tint)
  const name: string = buildName(source)
  const install = (): void => {
    engine.setInstallSource(source)
    onRun()
  }
  return (
    <Plate
      palette={palette}
      artwork={<AppIcon url={look.icon} name={name} size={PLATE_ICON} />}
      corner={<VersionMenu source={source} disabled={disabled} />}
      name={name}
      note={t(look.note)}
      button={<WideButton title={t("detail.install")} palette={palette} disabled={disabled} action={install} />}
    />
  )
}

function PairingSheet() {
  useLiveTick()
  const code = engine.pairingCode
  const steps = t("step.pair.cardSteps").split("\n")
  return (
    <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN, top: 32, bottom: 24 }} presentationDetents={["medium", "large"]} presentationDragIndicator="visible">
      <Caption>{t("step.pair.title")}</Caption>
      {code !== null
        ? (
          <VStack alignment="leading" spacing={6} padding={{ top: 12, bottom: 20 }}>
            <Text font={56} fontDesign="monospaced" fontWeight="semibold" kerning={6} monospacedDigit>{code}</Text>
            <Text font="footnote" foregroundStyle="secondaryLabel">{t("activity.pair.alert.body")}</Text>
          </VStack>
        )
        : <VStack padding={{ top: 12 }} />}
      <Hairline />
      <VStack alignment="leading" spacing={14} padding={{ top: 18 }}>
        {steps.map((line, index) => (
          <HStack key={`${index}`} alignment="firstTextBaseline" spacing={14}>
            <Text font={15} fontDesign="monospaced" fontWeight="medium" foregroundStyle="tertiaryLabel">{`0${index + 1}`}</Text>
            <Text font="body" multilineTextAlignment="leading">{line}</Text>
          </HStack>
        ))}
      </VStack>
      <Spacer />
    </VStack>
  )
}

function CertificateBlock({ trusted }: { trusted: boolean }) {
  useLiveTick()
  const busy = useObservable(false)
  const neutral = usePalette(undefined)
  const state = engine.certificatePushState
  return (
    <VStack alignment="leading" spacing={8} padding={{ top: 20 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <Hairline />
      <Text font="headline" padding={{ top: 12 }}>{t("install.certificate.title")}</Text>
      {trusted
        ? null
        : <Text font="footnote" foregroundStyle="secondaryLabel" multilineTextAlignment="leading">{t("install.certificate.body")}</Text>}
      {state === "sent"
        ? <Caption color="systemGreen">{t("install.certificate.sent")}</Caption>
        : (
          <VStack alignment="leading" spacing={8} padding={{ top: 6 }}>
            <WideButton
              title={t("install.certificate.button")}
              palette={neutral}
              disabled={busy.value === true}
              action={() => {
                busy.setValue(true)
                void engine.pushCertificate().finally(() => busy.setValue(false))
              }}
            />
            {state === "failed" ? <Text font="footnote" foregroundStyle="systemOrange">{t(trusted ? "install.certificate.notAccepted" : "install.certificate.failed")}</Text> : null}
          </VStack>
        )}
    </VStack>
  )
}

function FinishedSheet({ onClose }: { onClose: () => void }) {
  useLiveTick()
  const installed = engine.installedApp
  const who = identity()
  const neutral = usePalette(undefined)
  if (installed === null) return <VStack />
  return (
    <ScrollView presentationDetents={["medium", "large"]} presentationDragIndicator="visible">
      <VStack spacing={0} padding={{ horizontal: MARGIN, top: 36, bottom: 24 }}>
        <AppIcon url={who.iconURL} file={who.iconFile} name={installed.name} size={96} />
        <Caption>{t("install.finished")}</Caption>
        <Text font={26} fontWeight="bold" kerning={-0.6} padding={{ top: 6 }}>{installed.name}</Text>
        <Caption>{installed.version}</Caption>
        {installed.trust === "none"
          ? null
          : (
            <Text font="subheadline" foregroundStyle="secondaryLabel" multilineTextAlignment="center" padding={{ top: 16 }}>
              {t(installed.trust === "developer" ? "install.trustDeveloper" : "install.trust", { name: installed.name })}
            </Text>
          )}
        {engine.certificatePush === null ? null : <CertificateBlock trusted={installed.trust === "none"} />}
        <VStack padding={{ top: 24 }} frame={{ maxWidth: "infinity" }}>
          <WideButton title={t("button.done")} palette={neutral} action={onClose} />
        </VStack>
      </VStack>
    </ScrollView>
  )
}

export type Milestone = "installed" | "pairing"

export function milestoneNow(): Milestone | null {
  const steps = engine.steps
  const allDone = steps.length > 0 && engine.doneCount === steps.length
  if (allDone && engine.installedApp !== null && !milestoneDismissed("installed")) return "installed"
  if (engine.stateOf("pair") === "running" && !milestoneDismissed("pairing")) return "pairing"
  return null
}

export function MilestoneSheet({ milestone, onClose }: { milestone: Milestone | null, onClose: () => void }) {
  if (milestone === "installed") return <FinishedSheet onClose={onClose} />
  if (milestone === "pairing") return <PairingSheet />
  return <VStack />
}

export function RunBar({ onOpen }: { onOpen: () => void }) {
  useLiveTick()
  if (!engine.isRunning) return <VStack frame={{ height: 0 }} />
  return (
    <HStack padding={{ horizontal: 16, bottom: 8 }} transition={Transition.move("bottom").combined(Transition.opacity())}>
      <Button action={onOpen} buttonStyle="plain">
        <RunBarBody />
      </Button>
    </HStack>
  )
}

function RunBarBody() {
  useLiveTick()
  useProgressTick()
  const who = identity()
  const steps = engine.steps
  const current = currentStepOf(steps)
  const fraction = runProgress()
  const label = STAGE_LABEL[current.id] !== undefined ? t(STAGE_LABEL[current.id]) : engine.titleOf(current)
  return (
    <HStack spacing={12} padding={{ horizontal: 14, vertical: 10 }} frame={{ maxWidth: "infinity" }} contentShape="capsule" glassEffect="capsule">
      <AppIcon url={who.iconURL} file={who.iconFile} name={who.name} size={32} saturation={Math.max(fraction, 0.05)} />
      <VStack alignment="leading" spacing={1}>
        <Text font="subheadline" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{who.name}</Text>
        <Caption>{label}</Caption>
      </VStack>
      <Spacer />
      <Text font="subheadline" fontWeight="semibold" monospacedDigit foregroundStyle="label" contentTransition="numericText">{`${Math.round(fraction * 100)}%`}</Text>
    </HStack>
  )
}

const UNKNOWN_LINK: ReflectionSnapshot = {
  state: "unknown", wifi: null, mode: "rp", direct: null, hasInterface: false, hasRecord: false,
}

function useLink(): ReflectionSnapshot {
  const link = useObservable<ReflectionSnapshot>(UNKNOWN_LINK)
  useEffect(() => {
    let live = true
    let checking = false
    let ticks = 0
    const check = async () => {
      if (checking || engine.isRunning) return
      checking = true
      try {
        const next = await reflectionSnapshot()
        const previous = link.value
        if (live && (previous === undefined || previous.state !== next.state || previous.wifi !== next.wifi
          || previous.mode !== next.mode || previous.direct !== next.direct || previous.hasRecord !== next.hasRecord
          || previous.hasInterface !== next.hasInterface)) {
          link.setValue(next)
        }
      } finally {
        checking = false
      }
    }
    void check()
    const timer = setInterval(() => {
      ticks += 1
      if (link.value?.state === "connecting" || ticks % 5 === 0) void check()
    }, 1000)
    const device: any = (globalThis as any).Device
    const onNetworkChange = () => { void check() }
    try { device?.addNetworkChangeListener?.(onNetworkChange) } catch { }
    return () => {
      live = false
      clearInterval(timer)
      try { device?.removeNetworkChangeListener?.(onNetworkChange) } catch { }
    }
  }, [])
  return link.value ?? UNKNOWN_LINK
}

function useTvLink(tv: TvRecord | null): TvLinkState | "checking" {
  const link = useObservable<TvLinkState | "checking">("checking")
  const signature = tv === null ? "" : `${tv.udid}|${tv.ip ?? ""}|${tv.port ?? ""}|${tv.manual}`
  useEffect(() => {
    if (tv === null) return
    let live = true
    let checking = false
    let ticks = 0
    link.setValue("checking")
    const check = async () => {
      if (checking || engine.isRunning) return
      checking = true
      try {
        const next = await probeTvLink(tv)
        if (live) link.setValue(next)
      } finally {
        checking = false
      }
    }
    void check()
    const timer = setInterval(() => {
      ticks += 1
      if (ticks % 5 === 0) void check()
    }, 1000)
    const device: any = (globalThis as any).Device
    const onNetworkChange = () => { void check() }
    try { device?.addNetworkChangeListener?.(onNetworkChange) } catch { }
    return () => {
      live = false
      clearInterval(timer)
      try { device?.removeNetworkChangeListener?.(onNetworkChange) } catch { }
    }
  }, [signature])
  return link.value ?? "checking"
}

function InstallOptions({ disabled }: { disabled: boolean }) {
  useLiveTick()
  const custom = engine.customBundleId
  const showMoreMemory = engine.activeCustomCertificate === null
  return (
    <VStack spacing={0} padding={{ horizontal: MARGIN, top: 22 }}>
      <Toggle
        title={t("install.customBundleId")}
        value={custom !== null}
        onChanged={(on: boolean) => engine.setCustomBundleId(on ? "" : null)}
        disabled={disabled}
        font="subheadline"
        padding={{ vertical: 8 }}
      />
      {custom !== null
        ? (
          <HStack spacing={12} padding={{ vertical: 8 }}>
            <Text font="subheadline" foregroundStyle="secondaryLabel">{t("install.customBundleId.label")}</Text>
            <TextField
              title=""
              value={custom}
              multilineTextAlignment="trailing"
              fontDesign="monospaced"
              autocorrectionDisabled
              textInputAutocapitalization="never"
              foregroundStyle={custom.length === 0 || isValidBundleIdentifier(custom) ? "label" : "systemRed"}
              onChanged={(value: string) => engine.setCustomBundleId(value)}
              disabled={disabled}
            />
          </HStack>
        )
        : null}
      {showMoreMemory
        ? (
          <Toggle
            title={t("install.moreMemory")}
            value={engine.requestMoreMemory}
            onChanged={(on: boolean) => engine.setRequestMoreMemory(on)}
            disabled={disabled}
            font="subheadline"
            padding={{ vertical: 8 }}
          />
        )
        : null}
    </VStack>
  )
}

export function HomePage({ onSettings }: { onSettings: () => void }) {
  const dismiss = Navigation.useDismiss()
  useLiveTick()
  const link = useLink()
  const stageDismissed = useObservable(false)
  const addingTv = useObservable(false)
  const showingAppIds = useObservable(false)
  const milestone = milestoneNow()

  useEffect(() => {
    void (async () => {
      for (const source of INSTALL_SOURCES) await engine.loadCatalog(source)
    })()
  }, [])

  useEffect(() => {
    if (milestone !== null) showingAppIds.setValue(false)
  }, [milestone])

  const steps = engine.steps
  const running = engine.isRunning
  const allDone = steps.length > 0 && engine.doneCount === steps.length
  const stopped = stoppedStepOf(steps)
  const showStage = running || (stageDismissed.value !== true && (engine.doneCount > 0 || stopped !== null))
  const tvRecords = useTvRecords()
  const targetUdid = engine.tvTargetUdid
  const targetRecord = targetUdid === null ? null : tvRecords.find(record => record.udid === targetUdid) ?? null
  const tvLink = useTvLink(targetRecord)
  const status = targetRecord !== null ? tvHeroStatus(tvLink) : heroStatus(link)

  const run = () => {
    withAnimation(SWAP, () => {
      stageDismissed.setValue(false)
      void engine.runAll()
    })
  }
  const targetPairedTv = (record: TvRecord): void => {
    engine.setTvTargetUdid(record.udid)
    addingTv.setValue(false)
  }
  const closeStage = () => {
    withAnimation(SWAP, () => {
      stageDismissed.setValue(true)
      if (allDone) engine.reset("install")
    })
  }

  return (
    <NavigationStack>
      <ScrollView
        navigationTitle=""
        navigationBarTitleDisplayMode="inline"
        sheet={{
          isPresented: showingAppIds.value === true && milestone === null,
          onChanged: (open: boolean) => showingAppIds.setValue(open),
          content: <AppIdsSheet />,
        }}
        navigationDestination={{
          isPresented: addingTv.value === true,
          onChanged: (open: boolean) => addingTv.setValue(open),
          content: <AppleTvPage onPaired={targetPairedTv} />,
        }}
        toolbar={
          <Toolbar>
            <ToolbarItem placement="topBarLeading">
              <Button title={t("button.close")} systemImage="xmark" action={dismiss} />
            </ToolbarItem>
            <ToolbarItem placement="topBarTrailing">
              <Button title={t("button.settings")} systemImage="gearshape" action={onSettings} />
            </ToolbarItem>
          </Toolbar>
        }
      >
        <VStack alignment="leading" spacing={0} padding={{ bottom: 40 }}>
          <VStack alignment="leading" spacing={0} padding={{ horizontal: MARGIN }} animation={{ animation: SWAP, value: showStage }}>
            <HStack spacing={12}>
              <Caption>{t("app.title")}</Caption>
              <Spacer />
              <LinkStatus link={link} tv={targetRecord !== null ? tvLink : null} />
            </HStack>
            {showStage
              ? (
                <VStack key="stage" padding={{ top: 28, bottom: 28 }} transition={STAGE_IN}>
                  <RunStage onClose={closeStage} />
                </VStack>
              )
              : (
                <VStack key="hero" alignment="leading" spacing={0} padding={{ top: 10, bottom: 22 }} transition={STAGE_IN}>
                  <Menu
                    disabled={running}
                    label={
                      <HStack alignment="firstTextBaseline" spacing={8} contentShape="rect">
                        <Text font={42} fontWeight="bold" kerning={-1.2} lineLimit={1} minScaleFactor={0.6} foregroundStyle="label">
                          {targetRecord !== null ? targetRecord.name : engine.pairedDevice?.name ?? "iPhone"}
                        </Text>
                        <Image systemName="chevron.down" font={20} fontWeight="bold" foregroundStyle="tertiaryLabel" />
                      </HStack>
                    }
                  >
                    <Picker
                      key={`${targetUdid ?? ""}|${tvRecords.map(record => record.udid).join(",")}`}
                      title={t("install.target")}
                      pickerStyle="inline"
                      value={targetRecord !== null ? targetUdid ?? "" : ""}
                      onChanged={(value: unknown) => {
                        const udid = String(value)
                        engine.setTvTargetUdid(udid.length === 0 ? null : udid)
                      }}
                    >
                      <Text tag="">{engine.pairedDevice?.name ?? t("install.target.thisDevice")}</Text>
                      {tvRecords.map(record => <Text key={record.udid} tag={record.udid}>{record.name}</Text>)}
                    </Picker>
                    <Divider />
                    <Button title={t("install.target.addAppleTv")} systemImage="plus" action={() => addingTv.setValue(true)} />
                  </Menu>
                  <Text font={42} fontWeight="bold" kerning={-1.2} lineLimit={1} minScaleFactor={0.6} foregroundStyle={status.color}>
                    {t(status.key)}
                  </Text>
                </VStack>
              )}
            <Readout cells={readoutCells(onSettings, () => showingAppIds.setValue(true))} />
            <HStack padding={{ top: 34, bottom: 14 }}>
              <Text font="title2" fontWeight="bold" kerning={-0.4}>{t("stage.install")}</Text>
              <Spacer />
              <Picker
                title={t("install.channel")}
                value={engine.releaseChannel}
                onChanged={(value: unknown) => engine.setReleaseChannel(value as ReleaseChannel)}
                pickerStyle="segmented"
                disabled={running}
                frame={{ width: 180 }}
              >
                {RELEASE_CHANNELS.map(id => <Text key={id} tag={id}>{t(channelName(id))}</Text>)}
              </Picker>
            </HStack>
          </VStack>
          <ScrollView axes="horizontal" scrollIndicator="hidden" scrollTargetBehavior="viewAligned" contentMargins={{ edges: "horizontal", insets: MARGIN }}>
            <HStack spacing={14} scrollTargetLayout>
              <ImportPlate key="import" disabled={running} onRun={run} />
              {INSTALL_SOURCES.map(source => <BuildPlate key={source} source={source} disabled={running} onRun={run} />)}
            </HStack>
          </ScrollView>
          <InstallOptions disabled={running} />
        </VStack>
      </ScrollView>
    </NavigationStack>
  )
}
