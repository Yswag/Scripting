import type { ContentsShape } from "./contents"

export type DeliveryKind = "archive" | "folder" | "stream"

const FOLDER_FILES_PER_GB = 1500

const GB = 1e9

export function chooseDelivery(shape: ContentsShape, lent: boolean, streams: boolean = false): DeliveryKind {
  if (!lent) return "archive"
  if (shape.files * GB < FOLDER_FILES_PER_GB * shape.bytes) return "folder"
  return streams ? "stream" : "archive"
}
