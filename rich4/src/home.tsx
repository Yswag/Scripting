import {
  Button,
  HStack,
  Image,
  Navigation,
  ProgressView,
  ScrollView,
  Text,
  Toggle,
  VStack,
  useEffect,
  useState,
  type Color,
} from "scripting"
import { GameView } from "./game"
import { formatBytes } from "./format"
import { startHost, stopHost } from "./host"
import { wipeSaves } from "./wipe"
import { applyPatch, planUpdate, type AvailableUpdate, type UpdatePlan } from "./online"
import { setSyncEnabled, syncEnabled } from "./sync"
import {
  buildIndex,
  cleanupStale,
  hasIndex,
  heroImage,
  installFromRelease,
  isInstalled,
  readMeta,
  removeInstall,
  type InstallMeta,
  type Step,
} from "./install"

type Phase = "missing" | "busy" | "ready"

/** 每次開啟只查一次；離開遊戲回主畫面不重查。 */
let updateChecked: boolean = false

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 自畫的滿寬按鈕：borderedProminent 撐不開寬度，所以自己畫底。 */
function ActionButton(props: {
  title: string
  systemImage: string
  tint: Color
  textColor: Color
  action: () => void
}) {
  return (
    <Button buttonStyle="plain" action={props.action}>
      <VStack spacing={0} background={props.tint} clipShape="capsule" frame={{ maxWidth: "infinity" }}>
        <HStack spacing={8} padding={{ vertical: 15 }} frame={{ maxWidth: "infinity", alignment: "center" }}>
          <Image systemName={props.systemImage} foregroundStyle={props.textColor} />
          <Text font="headline" foregroundStyle={props.textColor}>{props.title}</Text>
        </HStack>
      </VStack>
    </Button>
  )
}

export function HomeView() {
  const initialReady: boolean = isInstalled()
  const [phase, setPhase] = useState<Phase>(() => (initialReady ? "ready" : "missing"))
  const [step, setStep] = useState<Step | null>(null)
  const [meta, setMeta] = useState<InstallMeta | null>(() => (initialReady ? readMeta() : null))
  const [error, setError] = useState<string>("")
  const [hero, setHero] = useState<string | null>(() => heroImage())
  const [update, setUpdate] = useState<AvailableUpdate | null>(null)
  const [sync, setSync] = useState<boolean>(() => syncEnabled())

  useEffect(() => {
    // 上次被殺掉可能留下 1.35 GB 的 ipa 或半個解壓目錄，進來先清掉
    void cleanupStale()
    // 更新檢查：只讀官方版號與檔案清單，不下載任何檔案
    void checkUpdate()
  }, [])

  /** 問官方更新通道：能只換幾個檔就只換那幾個。 */
  async function checkUpdate(): Promise<void> {
    if (updateChecked) return
    updateChecked = true
    if (!isInstalled()) return
    try {
      const plan: UpdatePlan = await planUpdate()
      setUpdate(plan.kind === "none" ? null : plan)
    } catch { /* 離線就算了，下次開再說 */ }
  }



  /** 只讀 meta.json，不掃目錄。 */
  function refresh(): void {
    const ready: boolean = isInstalled()
    setMeta(ready ? readMeta() : null)
    setHero(heroImage())
    setPhase(ready ? "ready" : "missing")
    setStep(null)
  }

  const onStep = (next: Step): void => setStep(next)

  async function installFromNet(): Promise<void> {
    setError("")
    setPhase("busy")
    try {
      await installFromRelease(onStep)
      refresh()
      // GitHub 的安裝包不一定是最新（線上通道會再往前走），裝完再問一次。
      updateChecked = false
      void checkUpdate()
    } catch (reason) {
      setError(message(reason))
      refresh()
    }
  }

  async function updateNow(): Promise<void> {
    const plan: AvailableUpdate | null = update
    if (plan === null) return
    if (plan.kind === "installer") {
      await installFromNet()
      return
    }
    setError("")
    setPhase("busy")
    try {
      await applyPatch(plan, onStep)
      setUpdate(null)
      refresh()
    } catch (reason) {
      setError(message(reason))
      refresh()
    }
  }

  async function play(): Promise<void> {
    setError("")
    if (!hasIndex()) {
      setPhase("busy")
      try {
        await buildIndex((fraction: number) => onStep({ label: "建立檔案索引", fraction }))
      } catch (reason) {
        setError(message(reason))
        refresh()
        return
      }
      refresh()
    }
    let base: string
    try {
      base = startHost()
    } catch (reason) {
      setError(message(reason))
      setPhase("ready")
      return
    }
    // fullScreen：滿版、沒有 sheet 的圓角，關掉就回首頁。
    // swipeBackBehavior：任何時候都能從左緣往右滑退出，不依賴遊戲的 DOM。
    try {
      await Navigation.present({
        element: <GameView url={base} />,
        modalPresentationStyle: "fullScreen",
        swipeBackBehavior: "dismiss",
      })
    } catch { /* 關閉時可能拋錯 */ }
    stopHost()
    refresh()
  }

  async function confirmDrop(): Promise<void> {
    const choice: number | null = await Dialog.actionSheet({
      title: "刪除遊戲檔案",
      message: `會釋放約 ${meta === null ? "1.35 GB" : formatBytes(meta.bytes)}。存檔不在遊戲檔案裡，預設會保留。`,
      cancelButton: true,
      actions: [
        { label: "保留存檔" },
        { label: "連存檔一起刪", destructive: true },
      ],
    })
    if (typeof choice !== "number") return
    await drop(choice === 1)
  }

  async function drop(withSaves: boolean): Promise<void> {
    stopHost()
    if (withSaves) {
      setPhase("busy")
      setStep({ label: "清除存檔", fraction: null })
      let wiped: boolean = false
      try { wiped = await wipeSaves() } catch { wiped = false }
      if (!wiped) {
        // 沒清掉就不刪遊戲（不然下次開場還原又冒出來，看起來像沒生效）。
        setError("存檔沒清掉，遊戲檔案先留著。可以再試一次。")
        refresh()
        return
      }
    }
    removeInstall()
    setError("")
    refresh()
  }

  const fraction: number | null = step?.fraction ?? null

  return (
    <ScrollView
      background="systemGroupedBackground"
      navigationTitle=""
      navigationBarTitleDisplayMode="inline"
    >
      <VStack spacing={18} alignment="leading" padding={{ horizontal: 20, top: 12, bottom: 40 }}>
        {hero === null ? null : (
          <VStack
            spacing={0}
            clipShape={{ type: "rect", cornerRadius: 22 }}
            frame={{ maxWidth: "infinity" }}
          >
            <Image
              filePath={hero}
              resizable
              aspectRatio={{ contentMode: "fill" }}
              frame={{ height: 320, maxWidth: "infinity", alignment: "top" }}
            />
          </VStack>
        )}

        <VStack spacing={8} alignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="title" fontWeight="bold">大富翁4</Text>
          <HStack spacing={8} alignment="center">
            <VStack
              spacing={0}
              background={phase === "ready" ? "systemGreen" : "tertiarySystemFill"}
              clipShape="capsule"
            >
              <HStack spacing={4} padding={{ horizontal: 10, vertical: 4 }} alignment="center">
                <Image
                  systemName={phase === "ready" ? "checkmark.circle.fill" : "circle"}
                  font="caption2"
                  foregroundStyle={phase === "ready" ? "white" : "secondaryLabel"}
                />
                <Text
                  font="caption"
                  fontWeight="semibold"
                  foregroundStyle={phase === "ready" ? "white" : "secondaryLabel"}
                >
                  {phase === "ready" ? "已就緒" : phase === "busy" ? "安裝中" : "尚未安裝"}
                </Text>
              </HStack>
            </VStack>
            {meta === null ? (
              phase === "missing" ? (
                <>
                  <Text font="caption" foregroundStyle="secondaryLabel">·</Text>
                  <Text font="caption" foregroundStyle="secondaryLabel">約 1.35 GB</Text>
                </>
              ) : null
            ) : (
              <>
                <Text font="caption" foregroundStyle="secondaryLabel">·</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">{formatBytes(meta.bytes)}</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">·</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">{meta.version === undefined ? "" : `v${meta.version.replace(/^v/, "")}`}</Text>
              </>
            )}
          </HStack>
        </VStack>

        {phase === "busy" ? (
          <VStack
            spacing={10}
            alignment="leading"
            padding={16}
            frame={{ maxWidth: "infinity" }}
            background="secondarySystemGroupedBackground"
            clipShape={{ type: "rect", cornerRadius: 16 }}
          >
            <Text font="subheadline">{step?.label ?? "準備中"}</Text>
            {fraction === null ? <ProgressView /> : <ProgressView value={fraction} total={1} />}
            {step?.detail === undefined ? null : (
              <Text font="footnote" foregroundStyle="secondaryLabel">{step.detail}</Text>
            )}
          </VStack>
        ) : null}

        <VStack spacing={12} alignment="leading" frame={{ maxWidth: "infinity" }}>
          {phase === "ready" && update !== null ? (
            <ActionButton
              title={update.kind === "patch"
                ? `更新到 v${update.version} · ${formatBytes(update.bytes)}`
                : `更新到 v${update.version} · 完整包`}
              systemImage="arrow.down.circle.fill"
              tint="systemOrange"
              textColor="white"
              action={() => void updateNow()}
            />
          ) : null}
          {phase === "ready" ? (
            <ActionButton
              title="開始遊戲"
              systemImage="play.fill"
              tint="accentColor"
              textColor="white"
              action={() => void play()}
            />
          ) : null}
          {phase === "missing" ? (
            <ActionButton
              title="下載並安裝"
              systemImage="arrow.down.circle.fill"
              tint="accentColor"
              textColor="white"
              action={() => void installFromNet()}
            />
          ) : null}
          {phase === "ready" ? (
            <ActionButton
              title="重新安裝"
              systemImage="arrow.clockwise"
              tint="tertiarySystemFill"
              textColor="label"
              action={() => void installFromNet()}
            />
          ) : null}
        </VStack>

        {phase === "ready" ? (
          <Toggle
            title="iCloud 存檔同步"
            value={sync}
            onChanged={(next: boolean) => { setSync(next); setSyncEnabled(next) }}
          />
        ) : null}

        {phase === "ready" ? (
          <HStack frame={{ maxWidth: "infinity", alignment: "center" }} padding={{ top: 8 }}>
            <Button
              role="destructive"
              buttonStyle="plain"
              action={() => void confirmDrop()}
            >
              <HStack spacing={6} alignment="center" padding={{ vertical: 8, horizontal: 14 }}>
                <Image systemName="trash" font="footnote" foregroundStyle="systemRed" />
                <Text font="footnote" foregroundStyle="systemRed">刪除遊戲檔案</Text>
              </HStack>
            </Button>
          </HStack>
        ) : null}

        {error === "" ? null : (
          <Text font="footnote" foregroundStyle="systemRed" frame={{ maxWidth: "infinity" }}>{error}</Text>
        )}
      </VStack>
    </ScrollView>
  )
}
