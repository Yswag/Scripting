import type { ContentsShape } from "./contents"

export type DeliveryKind = "archive" | "folder"

const FOLDER_FILES_PER_GB = 1500

const GB = 1e9

export function chooseDelivery(shape: ContentsShape, lent: boolean): DeliveryKind {
  if (!lent) return "archive"
  return shape.files * GB < FOLDER_FILES_PER_GB * shape.bytes ? "folder" : "archive"
}
