import { Button, type Color } from "scripting"
import { useStrings } from "../i18n"

export function CloseButton({ exit, tint = "label" }: { exit: () => void; tint?: Color }) {
  return <Button title={useStrings().common.close} systemImage="xmark" labelStyle="iconOnly" tint={tint} action={exit} />
}
