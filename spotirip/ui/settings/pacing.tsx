import { Button, HStack, List, Rectangle, Section, Spacer, Stepper, Text, Toggle, ZStack } from "scripting"
import { DEFAULT_PACING, stepPacing, type PacingNumber, type PacingPlan } from "../../services/download"
import type { Settings } from "../../services/settings"
import { useAppState, type AppController } from "../app/controller"
import {
  SPOTIFY_BG,
  SPOTIFY_GREEN,
  SPOTIFY_SURFACE,
  SPOTIFY_TEXT,
  SPOTIFY_TEXT_MUTED,
} from "../shared/theme"

export function pacingSummary(settings: Settings): string {
  if (!settings.pacingEnabled) return "關閉"
  const { minSeconds, maxSeconds }: PacingPlan = settings.pacing
  return (minSeconds === maxSeconds ? String(minSeconds) : String(minSeconds) + "–" + String(maxSeconds)) + " 秒"
}

function isDefault(plan: PacingPlan): boolean {
  return (Object.keys(DEFAULT_PACING) as Array<keyof PacingPlan>)
    .every((name: keyof PacingPlan): boolean => plan[name] === DEFAULT_PACING[name])
}

function rowBackground() {
  return <Rectangle fill={SPOTIFY_SURFACE} />
}

function StepperRow({ title, value, onStep }: { title: string; value: string; onStep: (direction: 1 | -1) => void }) {
  return (
    <Stepper listRowBackground={rowBackground()} onIncrement={() => onStep(1)} onDecrement={() => onStep(-1)}>
      <HStack>
        <Text foregroundStyle={SPOTIFY_TEXT}>{title}</Text>
        <Spacer />
        <Text monospacedDigit foregroundStyle={SPOTIFY_TEXT_MUTED}>{value}</Text>
      </HStack>
    </Stepper>
  )
}

export function PacingScreen({ app }: { app: AppController }) {
  const { pacing, pacingEnabled }: Settings = useAppState(app).settings
  const step = (name: PacingNumber) => (direction: 1 | -1): void => {
    app.configure({ pacing: stepPacing(app.settings().pacing, name, direction) })
  }

  return (
    <ZStack navigationTitle="配速" navigationBarTitleDisplayMode="inline">
      <Rectangle fill={SPOTIFY_BG} ignoresSafeArea={true} />
      <List listStyle="insetGroup" scrollContentBackground="hidden" tint={SPOTIFY_GREEN}>
        <Section>
          <Toggle
            title="配速"
            tint={SPOTIFY_GREEN}
            value={pacingEnabled}
            listRowBackground={rowBackground()}
            onChanged={(value: boolean) => { app.configure({ pacingEnabled: value }) }}
          />
        </Section>
        {pacingEnabled ? (
          <>
            <Section header={<Text foregroundStyle={SPOTIFY_TEXT_MUTED}>每首間隔</Text>}>
              <StepperRow title="最短" value={String(pacing.minSeconds) + " 秒"} onStep={step("minSeconds")} />
              <StepperRow title="最長" value={String(pacing.maxSeconds) + " 秒"} onStep={step("maxSeconds")} />
            </Section>
            <Section>
              <Toggle
                title="長休息"
                tint={SPOTIFY_GREEN}
                value={pacing.longEnabled}
                listRowBackground={rowBackground()}
                onChanged={(value: boolean) => { app.configure({ pacing: { ...app.settings().pacing, longEnabled: value } }) }}
              />
              {pacing.longEnabled ? (
                <>
                  <StepperRow title="每隔" value={String(pacing.longEvery) + " 首"} onStep={step("longEvery")} />
                  <StepperRow title="最短" value={String(pacing.longMinSeconds) + " 秒"} onStep={step("longMinSeconds")} />
                  <StepperRow title="最長" value={String(pacing.longMaxSeconds) + " 秒"} onStep={step("longMaxSeconds")} />
                </>
              ) : null}
            </Section>
            <Section>
              <Button
                title="還原預設"
                tint={SPOTIFY_GREEN}
                disabled={isDefault(pacing)}
                listRowBackground={rowBackground()}
                action={() => { app.configure({ pacing: { ...DEFAULT_PACING } }) }}
              />
            </Section>
          </>
        ) : null}
      </List>
    </ZStack>
  )
}
