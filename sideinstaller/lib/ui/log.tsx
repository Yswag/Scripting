import { Button, LazyVStack, ScrollView, Text, Toolbar, ToolbarItem, type Color } from "scripting"
import type { LogLevel } from "../engine"
import { t } from "../i18n"
import { EmptyState, MARGIN } from "./design"
import { engine, useLiveTick } from "./engine"

const LEVEL_COLOR: Record<LogLevel, Color> = {
  info: "secondaryLabel",
  ok: "systemGreen",
  warn: "systemOrange",
  error: "systemRed",
}

function copyLog(): void {
  const text = engine.log
    .slice()
    .reverse()
    .map(line => `${line.at.toISOString()} [${line.level}] ${line.text}`)
    .join("\n")
  void Pasteboard.setString(text)
}

export function LogPage() {
  useLiveTick()
  const lines = engine.log
  return (
    <ScrollView
      navigationTitle={t("settings.log")}
      navigationBarTitleDisplayMode="inline"
      toolbar={
        <Toolbar>
          <ToolbarItem placement="topBarTrailing">
            <Button title={t("button.copy")} systemImage="doc.on.doc" action={copyLog} disabled={lines.length === 0} />
          </ToolbarItem>
          <ToolbarItem placement="topBarTrailing">
            <Button title={t("button.clear")} systemImage="trash" action={() => engine.clearLog()} disabled={lines.length === 0} />
          </ToolbarItem>
        </Toolbar>
      }
    >
      {lines.length === 0
        ? <EmptyState systemImage="text.alignleft" title={t("log.empty")} />
        : (
          <LazyVStack alignment="leading" spacing={6} padding={{ horizontal: MARGIN, vertical: 16 }}>
            {lines.map((line, index) => (
              <Text
                key={`${lines.length - index}`}
                font={12}
                fontDesign="monospaced"
                foregroundStyle={LEVEL_COLOR[line.level]}
                multilineTextAlignment="leading"
                textSelection
                frame={{ maxWidth: "infinity", alignment: "leading" }}
              >
                {`${line.at.toLocaleTimeString()}  ${line.text}`}
              </Text>
            ))}
          </LazyVStack>
        )}
    </ScrollView>
  )
}
