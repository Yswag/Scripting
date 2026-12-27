import type { AbortSignal } from "scripting"
import { sleep, throwIfAborted } from "../async"
import { readTitleId } from "../mp4"
import { numberedPath } from "../paths"

const RELEASE_CHECK_MS = 100

export interface DestinationRequest {
  base: string
  titleId: number | undefined
  unidentified: "same" | "different"
  signal?: AbortSignal
}

export interface Destination {
  path: string
  exists: boolean
}

interface Claim {
  titleId: number | undefined
}

const claims = new Map<string, Claim>()

function holdsSameTitle(path: string, { titleId, unidentified }: DestinationRequest): boolean {
  const found = readTitleId(path)
  return titleId === undefined || found === null ? unidentified === "same" : found === titleId
}

async function claim(request: DestinationRequest): Promise<Destination> {
  const { base, titleId, signal } = request
  let index = 1
  for (;;) {
    throwIfAborted(signal)
    const path = numberedPath(base, index)
    const current = claims.get(path)
    if (current !== undefined && current.titleId === titleId) {
      await sleep(RELEASE_CHECK_MS, signal)
      continue
    }
    const exists = current === undefined && FileManager.existsSync(path)
    if (current !== undefined || (exists && !holdsSameTitle(path, request))) {
      index += 1
      continue
    }
    claims.set(path, { titleId })
    return { path, exists }
  }
}

export async function withDestination<T>(request: DestinationRequest, run: (destination: Destination) => Promise<T>): Promise<T> {
  const destination = await claim(request)
  try {
    return await run(destination)
  } finally {
    claims.delete(destination.path)
  }
}
