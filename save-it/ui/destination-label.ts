import type { Destination } from "./gateway"
import { t } from "./i18n"

export interface DestinationLabel {
  parent: string | null
  name: string
}

export function destinationLabel(dest: Destination | null): DestinationLabel {
  if (!dest) return { parent: null, name: t().savedMessages }
  if (dest.topicId && dest.topicTitle) return { parent: dest.title, name: dest.topicTitle }
  return { parent: null, name: dest.title }
}

export function destinationLine(dest: Destination | null): string {
  const { parent, name } = destinationLabel(dest)
  return parent ? `${parent} › ${name}` : name
}
