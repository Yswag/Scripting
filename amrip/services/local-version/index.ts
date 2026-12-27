import type { AbortSignal } from "scripting"
import type { AmpReader } from "../apple/amp"
import { mediaRefOf, type MediaRef } from "../catalog"

const IDS_PER_REQUEST = 100
const LOOKUPS = 6

export interface LocalVersion {
  id: string
  albumTitle: string | null
}

function normalized(title: string | null | undefined): string {
  return (title ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim()
}

function sameTitle(left: string | null | undefined, right: string | null | undefined): boolean {
  return normalized(left) !== "" && normalized(left) === normalized(right)
}

function score(candidate: MediaRef, wanted: MediaRef): number {
  const album = sameTitle(candidate.album?.title, wanted.album?.title) ? 4 : 0
  const title = sameTitle(candidate.title, wanted.title) ? 2 : 0
  const gap = candidate.durationMs === null || wanted.durationMs === null ? Infinity : Math.abs(candidate.durationMs - wanted.durationMs)
  return album + title + (gap <= 2000 ? 1 : 0)
}

export function pickLocalVersion(candidates: MediaRef[], wanted: MediaRef): LocalVersion | null {
  let best: MediaRef | null = null
  for (const candidate of candidates) {
    if (best === null || score(candidate, wanted) > score(best, wanted)) best = candidate
  }
  if (best === null) return null
  const title = best.album?.title ?? null
  const differs = wanted.album !== null && title !== null && !sameTitle(title, wanted.album.title)
  return { id: best.id, albumTitle: differs ? title : null }
}

async function originalOf(amp: AmpReader, wanted: MediaRef, signal?: AbortSignal): Promise<MediaRef> {
  const region = wanted.album?.storefront
  if (region === undefined) return wanted
  const json = await amp.get(`/v1/catalog/${region}/songs/${wanted.id}`, {}, signal)
  return mediaRefOf(json?.data?.[0]) ?? wanted
}

export async function findLocalVersion(amp: AmpReader, storefront: string, wanted: MediaRef, signal?: AbortSignal): Promise<LocalVersion | null> {
  if (wanted.isrc === null) return null
  const json = await amp.get(`/v1/catalog/${storefront}/songs`, { "filter[isrc]": wanted.isrc }, signal)
  const data: any[] = Array.isArray(json?.data) ? json.data : []
  const playable = data.filter((item: any) => item?.attributes?.playParams !== undefined && item.id !== wanted.id)
  if (playable.length === 0) return null
  const candidates = playable.map((item: any) => mediaRefOf(item)).filter((ref): ref is MediaRef => ref !== null)
  return pickLocalVersion(candidates, await originalOf(amp, wanted, signal))
}

export async function libraryCatalogId(amp: AmpReader, ref: MediaRef, signal?: AbortSignal): Promise<string | null> {
  if (ref.catalogId !== undefined) return ref.catalogId
  const json = await amp.get(`/v1/me/library/songs/${ref.id}`, { include: "catalog", extend: "extendedAssetUrls" }, signal)
  const item = json?.data?.[0]
  if (item === undefined) throw new Error("library: song not found")
  return mediaRefOf(item)?.catalogId ?? null
}

async function inBatches<T, R>(items: T[], size: number, run: (batch: T[]) => Promise<R[]>): Promise<R[]> {
  const results: R[] = []
  for (let start = 0; start < items.length; start += size) results.push(...await run(items.slice(start, start + size)))
  return results
}

function isKnownLocal(ref: MediaRef, storefront: string): boolean {
  return !ref.library && ref.playable && ref.album?.storefront === storefront
}

async function playableIds(amp: AmpReader, storefront: string, ids: string[], signal?: AbortSignal): Promise<Set<string>> {
  const found = await inBatches(ids, IDS_PER_REQUEST, async batch => {
    const json = await amp.get(`/v1/catalog/${storefront}/songs`, { ids: batch.join(",") }, signal)
    const data: any[] = Array.isArray(json?.data) ? json.data : []
    return data.filter((item: any) => item?.attributes?.playParams).map((item: any) => String(item.id))
  })
  return new Set(found)
}

export async function localSongIds(amp: AmpReader, media: MediaRef[], signal?: AbortSignal): Promise<Array<string | null>> {
  const storefront = await amp.storefront()
  const ids = await inBatches(media, LOOKUPS, batch => Promise.all(batch.map(async ref =>
    ref.type !== "song" ? null : ref.library ? libraryCatalogId(amp, ref, signal) : ref.id)))
  const unsure = ids.filter((id, index): id is string => id !== null && !isKnownLocal(media[index], storefront))
  const confirmed = await playableIds(amp, storefront, [...new Set(unsure)], signal)
  const positions = media.map((_, index) => index)
  return inBatches(positions, LOOKUPS, batch => Promise.all(batch.map(async index => {
    const id = ids[index]
    if (id === null || isKnownLocal(media[index], storefront) || confirmed.has(id)) return id
    return (await findLocalVersion(amp, storefront, media[index], signal))?.id ?? null
  })))
}
