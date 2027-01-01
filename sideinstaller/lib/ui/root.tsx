import { Rectangle, VStack, ZStack, useEffect, useObservable } from "scripting"
import { dismissMilestone, engine, useLiveTick } from "./engine"
import { HomePage } from "./home"
import { watchInstallCard } from "./install-card"
import { ipaImporter, useIpaImporter } from "./ipa-importer"
import { MilestoneSheet, milestoneNow } from "./milestones"
import { runPresenter, useRunView } from "./run-presenter"
import { RunScreen } from "./run-screen"

const CARD_IN = Animation.spring({ duration: 0.42, bounce: 0.14 })
const CARD_OUT = Animation.spring({ duration: 0.32, bounce: 0 })
const BACKDROP_IN = Animation.easeOut(0.28)
const BACKDROP_OUT = Animation.easeIn(0.24)
const CARD_HIDDEN_OFFSET = 540
const REVEAL_DELAY_MS = 24
const UNMOUNT_DELAY_MS = 380

function useCardPresence(showing: boolean): { mounted: boolean, open: boolean, openTick: number } {
  const mounted = useObservable(showing)
  const open = useObservable(showing)
  const openTick = useObservable(0)

  useEffect(() => {
    if (showing) {
      openTick.setValue((openTick.value ?? 0) + 1)
      if (mounted.value !== true) {
        mounted.setValue(true)
        const timer: number = setTimeout(() => { open.setValue(true) }, REVEAL_DELAY_MS)
        return () => { clearTimeout(timer) }
      }
      if (open.value !== true) open.setValue(true)
      return
    }
    if (open.value === true) open.setValue(false)
    if (mounted.value === true) {
      const timer: number = setTimeout(() => { mounted.setValue(false) }, UNMOUNT_DELAY_MS)
      return () => { clearTimeout(timer) }
    }
  }, [showing])

  return { mounted: mounted.value === true, open: open.value === true, openTick: openTick.value ?? 0 }
}

export function RootView() {
  useLiveTick()
  useIpaImporter()
  useEffect(watchInstallCard, [])
  const view = useRunView()
  const milestoneTick = useObservable(0)

  const showingCard = view === "open" || ipaImporter.isPanelOpen
  const presence = useCardPresence(showingCard)
  const rawMilestone = milestoneNow()
  const milestone = rawMilestone === "installed" && view === "open" ? null : rawMilestone
  const closeMilestone = (): void => {
    if (milestone === null) return
    dismissMilestone(milestone)
    if (milestone === "installed") runPresenter.close()
    milestoneTick.setValue((milestoneTick.value ?? 0) + 1)
  }

  const dismissCard = (): void => {
    if (ipaImporter.isPanelOpen) {
      if (ipaImporter.download === null) ipaImporter.closePanel()
      return
    }
    if (runPresenter.draft !== null || !engine.inRun) {
      runPresenter.close()
      return
    }
    runPresenter.minimize()
  }

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      sensoryFeedback={{ trigger: presence.openTick, feedback: "impactSoft" }}
      sheet={{
        isPresented: milestone !== null,
        onChanged: (open: boolean) => { if (!open) closeMilestone() },
        content: <MilestoneSheet milestone={milestone} onClose={closeMilestone} />,
      }}
    >
      <HomePage />
      <Rectangle
        fill="rgba(0,0,0,0.34)"
        ignoresSafeArea
        zIndex={1}
        opacity={presence.open ? 1 : 0}
        allowsHitTesting={showingCard}
        accessibilityHidden={!showingCard}
        animation={{ animation: presence.open ? BACKDROP_IN : BACKDROP_OUT, value: presence.open }}
        onTapGesture={dismissCard}
      />
      <VStack
        spacing={0}
        zIndex={2}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "bottom" }}
        allowsHitTesting={showingCard}
        accessibilityHidden={!showingCard}
      >
        <VStack
          spacing={0}
          frame={{ maxWidth: "infinity" }}
          offset={{ x: 0, y: presence.open ? 0 : CARD_HIDDEN_OFFSET }}
          animation={{ animation: presence.open ? CARD_IN : CARD_OUT, value: presence.open }}
        >
          {presence.mounted ? <RunScreen active={showingCard} /> : null}
        </VStack>
      </VStack>
    </ZStack>
  )
}

export default RootView
