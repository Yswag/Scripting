import { Button, HStack, List, Rectangle, Section, Text, TextField, VStack, ZStack, useRef, useState } from "scripting"
import {
  DEFAULT_TEMPLATE,
  TEMPLATE_PARAMETERS,
  renderTemplate,
  unknownTemplateParameters,
  type TemplateParameter,
  type TemplateValues,
} from "../../services/download"
import type { AppController } from "../app/controller"
import {
  SPOTIFY_BG,
  SPOTIFY_DANGER,
  SPOTIFY_GREEN,
  SPOTIFY_SURFACE,
  SPOTIFY_TEXT,
  SPOTIFY_TEXT_MUTED,
} from "../shared/theme"

const PARAMETER_LABELS: Record<TemplateParameter, string> = {
  albumartist: "專輯歌手",
  artist: "歌曲歌手",
  album: "專輯",
  title: "歌名",
  track: "曲號",
  disc: "碟號",
  ext: "副檔名",
}

const EXAMPLE: TemplateValues = {
  albumartist: "Kid Milli",
  artist: "OKASHII",
  album: "MAINSTREAM 2",
  title: "Calvin and Klein",
  track: "5",
  disc: "1",
  ext: "flac",
}

export interface TemplatePreview {
  valid: boolean
  text: string
}

export function previewTemplate(template: string): TemplatePreview {
  if (template.trim() === "") return { valid: false, text: "模板是空的" }
  const unknown: string[] = unknownTemplateParameters(template)
  if (unknown.length > 0) return { valid: false, text: "沒有這個參數：" + unknown.join("、") }
  try {
    return { valid: true, text: renderTemplate(template, EXAMPLE).join(" / ") }
  } catch {
    return { valid: false, text: "路徑超出輸出目錄" }
  }
}

function rowBackground() {
  return <Rectangle fill={SPOTIFY_SURFACE} />
}

function Header({ title }: { title: string }) {
  return <Text foregroundStyle={SPOTIFY_TEXT_MUTED}>{title}</Text>
}

function ParameterRow({ name, onInsert }: { name: TemplateParameter; onInsert: () => void }) {
  return (
    <Button buttonStyle="plain" listRowBackground={rowBackground()} action={onInsert}>
      <HStack spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
        <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text foregroundStyle={SPOTIFY_TEXT}>{PARAMETER_LABELS[name]}</Text>
          <Text font="caption" monospaced foregroundStyle={SPOTIFY_GREEN}>{"{" + name + "}"}</Text>
        </VStack>
        <Text foregroundStyle={SPOTIFY_TEXT_MUTED} lineLimit={1}>{EXAMPLE[name]}</Text>
      </HStack>
    </Button>
  )
}

export function TemplateScreen({ app }: { app: AppController }) {
  const [template, setTemplate] = useState<string>(app.settings().template)
  const draft = useRef<string>(template)
  const preview: TemplatePreview = previewTemplate(template)

  const change = (value: string): void => {
    const next: string = value.replace(/[\r\n]+/g, "")
    draft.current = next
    setTemplate(next)
  }

  const save = (): void => {
    const next: string = draft.current as string
    if (previewTemplate(next).valid && next !== app.settings().template) app.configure({ template: next })
  }

  const apply = (value: string): void => {
    change(value)
    save()
  }

  return (
    <ZStack navigationTitle="檔名" navigationBarTitleDisplayMode="inline" onDisappear={save}>
      <Rectangle fill={SPOTIFY_BG} ignoresSafeArea={true} />
      <List listStyle="insetGroup" scrollContentBackground="hidden" scrollDismissesKeyboard="interactively" tint={SPOTIFY_GREEN}>
        <Section header={<Header title="模板" />}>
          <TextField
            title=""
            value={template}
            axis="vertical"
            lineLimit={{ min: 1, max: 4 }}
            autocorrectionDisabled={true}
            textInputAutocapitalization="never"
            listRowBackground={rowBackground()}
            onChanged={change}
            onBlur={save}
          />
        </Section>
        <Section header={<Header title="預覽" />}>
          <Text foregroundStyle={preview.valid ? SPOTIFY_TEXT : SPOTIFY_DANGER} listRowBackground={rowBackground()}>
            {preview.text}
          </Text>
        </Section>
        <Section header={<Header title="參數" />}>
          {TEMPLATE_PARAMETERS.map((name: TemplateParameter) => (
            <ParameterRow key={name} name={name} onInsert={() => apply((draft.current as string) + "{" + name + "}")} />
          ))}
        </Section>
        <Section>
          <Button
            title="還原預設"
            tint={SPOTIFY_GREEN}
            disabled={template === DEFAULT_TEMPLATE}
            listRowBackground={rowBackground()}
            action={() => apply(DEFAULT_TEMPLATE)}
          />
        </Section>
      </List>
    </ZStack>
  )
}
