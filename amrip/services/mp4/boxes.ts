import type { Bytes } from "../encoding"

export interface Mp4Box {
  start: number
  data: number
  end: number
  kind: string
}

export const MP4_MALFORMED = "mp4: malformed box layout"
export const MP4_UNSUPPORTED = "mp4: unsupported box layout"

export function u16At(buf: Bytes, at: number): number {
  if (at < 0 || at + 2 > buf.length) throw new Error(MP4_MALFORMED)
  return (buf[at] << 8) | buf[at + 1]
}

export function u32At(buf: Bytes, at: number): number {
  if (at < 0 || at + 4 > buf.length) throw new Error(MP4_MALFORMED)
  return ((buf[at] << 24) | (buf[at + 1] << 16) | (buf[at + 2] << 8) | buf[at + 3]) >>> 0
}

export function u64At(buf: Bytes, at: number): number {
  if (at < 0 || at + 8 > buf.length) throw new Error(MP4_MALFORMED)
  let value = 0
  for (let index = 0; index < 8; index += 1) value = value * 256 + buf[at + index]
  return value
}

export function boxKind(buf: Bytes, at: number): string {
  return String.fromCharCode(buf[at], buf[at + 1], buf[at + 2], buf[at + 3])
}

export function asciiAt(buf: Bytes, at: number, length: number): string | null {
  if (at < 0 || at + length > buf.length) return null
  let text = ""
  for (let index = 0; index < length; index += 1) text += String.fromCharCode(buf[at + index])
  return text
}

export function writeAscii(buf: Uint8Array, at: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) buf[at + index] = text.charCodeAt(index)
}

export function readBoxes(buf: Bytes, start: number, end: number): Mp4Box[] {
  if (end > buf.length || start > end) throw new Error(MP4_MALFORMED)
  const out: Mp4Box[] = []
  let at = start
  while (at < end) {
    if (at + 8 > end) throw new Error(MP4_MALFORMED)
    const small = u32At(buf, at)
    const kind = boxKind(buf, at + 4)
    let header = 8
    let size = small
    if (small === 1) {
      header = 16
      size = u64At(buf, at + 8)
    } else if (small === 0) {
      size = end - at
    }
    if (size < header) throw new Error(MP4_MALFORMED)
    const next = at + size
    if (next > end) throw new Error(MP4_MALFORMED)
    out.push({ start: at, data: at + header, end: next, kind })
    at = next
  }
  return out
}

export function childBox(buf: Bytes, parent: Mp4Box, kind: string, skip: number): Mp4Box {
  const found = findChildBox(buf, parent, kind, skip)
  if (found === null) throw new Error(MP4_UNSUPPORTED)
  return found
}

export function findChildBox(buf: Bytes, parent: Mp4Box, kind: string, skip: number): Mp4Box | null {
  for (const box of readBoxes(buf, parent.data + skip, parent.end)) {
    if (box.kind === kind) return box
  }
  return null
}

export function topLevelBoxes(buf: Bytes): Mp4Box[] {
  return readBoxes(buf, 0, buf.length)
}
