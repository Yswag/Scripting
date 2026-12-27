import { closeQuietly, fileSize, readAt } from "../files"
import { u16At, u32At, type Mp4Box } from "./boxes"
import { scanBoxes } from "./file-boxes"

const DESCRIPTION_PATH: string[] = ["mdia", "minf", "stbl", "stsd"]
const FULL_BOX_HEADER = 4
const ENTRY_COUNT = 4
const AUDIO_ENTRY_SIZE = 28
const ENTRY_SAMPLE_RATE = 24
const ALAC_CONFIG_SIZE = 24
const ALAC_BIT_DEPTH = 5
const ALAC_SAMPLE_RATE = 20

export interface Mp4AudioFormat {
  codec: "ALAC" | "AAC" | "Atmos"
  bitDepth: number | null
  sampleRate: number
}

function childOf(file: FileEntity, start: number, end: number, kind: string): Mp4Box | undefined {
  return scanBoxes(file, start, end).find(box => box.kind === kind)
}

function descriptionsOf(file: FileEntity, track: Mp4Box): Mp4Box[] {
  let current: Mp4Box = track
  for (const kind of DESCRIPTION_PATH) {
    const found = childOf(file, current.data, current.end, kind)
    if (found === undefined) return []
    current = found
  }
  return scanBoxes(file, current.data + FULL_BOX_HEADER + ENTRY_COUNT, current.end)
}

function formatOf(file: FileEntity, entry: Mp4Box): Mp4AudioFormat | null {
  if (entry.kind === "mp4a") {
    return { codec: "AAC", bitDepth: null, sampleRate: u16At(readAt(file, entry.data + ENTRY_SAMPLE_RATE, 2), 0) }
  }
  if (entry.kind === "ec-3") {
    return { codec: "Atmos", bitDepth: null, sampleRate: u16At(readAt(file, entry.data + ENTRY_SAMPLE_RATE, 2), 0) }
  }
  if (entry.kind !== "alac") return null
  const box = childOf(file, entry.data + AUDIO_ENTRY_SIZE, entry.end, "alac")
  if (box === undefined) return null
  const config = readAt(file, box.data + FULL_BOX_HEADER, ALAC_CONFIG_SIZE)
  return { codec: "ALAC", bitDepth: config[ALAC_BIT_DEPTH], sampleRate: u32At(config, ALAC_SAMPLE_RATE) }
}

export function readMp4AudioFormat(path: string): Mp4AudioFormat | null {
  let file: FileEntity | null = null
  try {
    const source = FileEntity.openForReading(path)
    file = source
    const movie = childOf(source, 0, fileSize(path), "moov")
    if (movie === undefined) return null
    for (const track of scanBoxes(source, movie.data, movie.end)) {
      if (track.kind !== "trak") continue
      for (const entry of descriptionsOf(source, track)) {
        const format = formatOf(source, entry)
        if (format !== null) return format
      }
    }
    return null
  } finally {
    closeQuietly(file)
  }
}
