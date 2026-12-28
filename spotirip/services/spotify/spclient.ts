import { fetch } from "scripting"
import { playplayClientInfo } from "../playplay/resources"
import { decodeBatchedExtensionResponse, encodeBatchedEntityRequest } from "./proto/extended"
import { decodeAudioFilesExtension, decodeStorageResolve, encodePlayPlayLicenseRequest, type ExtendedAudioFileInfo } from "./proto/metadata"
import { decodeSelectedListContent, type SelectedListContent } from "./proto/playlist"
import { isPlaylistPageUrl, playlistIdFromPageUrl, playlistPageUrl } from "./playlist"
import { bytesToHex, hexToBytes, type Bytes } from "./crypto"

export const EXTENSION_AUDIO_FILES: number = 5
export const EXTENSION_ARTIST_V4: number = 8
export const EXTENSION_ALBUM_V4: number = 9
export const EXTENSION_TRACK_V4: number = 10
export const EXTENSION_SHOW_V4: number = 11
export const EXTENSION_EPISODE_V4: number = 12

export class PlayPlayStatusError extends Error {
  readonly statusCode: number
  readonly body: string

  constructor(statusCode: number, body: string) {
    const excerpt: string = body.length > 200 ? body.slice(0, 200) : body
    super("playplay license request status " + statusCode + ": " + excerpt)
    this.name = "PlayPlayStatusError"
    this.statusCode = statusCode
    this.body = body
  }
}

export type TokenProvider = (forceNew: boolean) => Promise<string>

export interface SpclientOptions {
  addresses: string[]
  deviceId: string
  clientToken: string
  tokenProvider: TokenProvider
}

export interface SpclientResponse {
  status: number
  body: Bytes
}

let cachedTimeZone: string | null = null

function deviceTimeZone(): string {
  if (cachedTimeZone !== null) return cachedTimeZone
  let zone: string = "UTC"
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (typeof resolved === "string" && resolved !== "") zone = resolved
  } catch {}
  cachedTimeZone = zone
  return zone
}

export class Spclient {
  private addresses: string[]
  private addressIndex: number = 0
  private deviceId: string
  private clientToken: string
  private tokenProvider: TokenProvider

  constructor(options: SpclientOptions) {
    if (options.addresses.length === 0) throw new Error("spclient: no host")
    this.addresses = options.addresses.slice()
    this.deviceId = options.deviceId
    this.clientToken = options.clientToken
    this.tokenProvider = options.tokenProvider
  }

  get host(): string {
    return this.addresses[this.addressIndex]
  }

  get baseUrl(): string {
    return "https://" + this.host
  }

  setClientToken(token: string): void {
    this.clientToken = token
  }

  async send(method: string, path: string, body: Bytes | null, headers: Record<string, string>): Promise<SpclientResponse> {
    let forceNew = false
    let networkAttempts = 0
    const maxNetworkAttempts: number = Math.max(2, this.addresses.length)
    while (true) {
      const token = await this.tokenProvider(forceNew)
      const merged: Record<string, string> = {}
      for (const key of Object.keys(headers)) merged[key] = headers[key]
      if (body !== null && merged["Content-Type"] === undefined) merged["Content-Type"] = "application/x-protobuf"
      merged["Client-Token"] = this.clientToken
      merged["Authorization"] = "Bearer " + token
      let response
      try {
        response = await fetch(this.baseUrl + path, {
          method,
          headers: merged,
          body: body ?? undefined,
          timeout: 60,
        })
      } catch (error) {
        networkAttempts += 1
        if (networkAttempts < maxNetworkAttempts) {
          if (this.addresses.length > 1) this.addressIndex = (this.addressIndex + 1) % this.addresses.length
          continue
        }
        throw error instanceof Error ? error : new Error(String(error))
      }
      if (response.status === 401 && !forceNew) {
        forceNew = true
        try { await response.arrayBuffer() } catch {}
        continue
      }
      const bytes = new Uint8Array(await response.arrayBuffer())
      return { status: response.status, body: bytes }
    }
  }

  async extendedMetadata(uri: string, kind: number): Promise<Bytes> {
    const request = encodeBatchedEntityRequest([{ uri, kinds: [kind] }])
    const response = await this.send("POST", "/extended-metadata/v0/extended-metadata", request, {})
    if (response.status !== 200) throw new Error("extended metadata HTTP " + response.status)
    const arrays = decodeBatchedExtensionResponse(response.body)
    for (const array of arrays) {
      if (array.extensionKind !== kind) continue
      for (const data of array.extensionData) {
        if (data.entityUri !== uri) continue
        if (data.statusCode !== 200) throw new Error("extended metadata request returned status " + data.statusCode)
        return data.value
      }
    }
    throw new Error("extended metadata with kind " + kind + " not found")
  }

  async audioFiles(uri: string): Promise<ExtendedAudioFileInfo[]> {
    return decodeAudioFilesExtension(await this.extendedMetadata(uri, EXTENSION_AUDIO_FILES))
  }

  async playlistContent(pageUrl: string): Promise<SelectedListContent> {
    if (!isPlaylistPageUrl(pageUrl)) throw new Error("invalid hm url: " + pageUrl)
    const response = await this.send("GET", "/" + pageUrl.slice("hm://".length), null, {})
    if (response.status !== 200) throw new Error("invalid status code from playlist: " + response.status)
    return decodeSelectedListContent(response.body)
  }

  async playlistContext(playlistId: string): Promise<SelectedListContent> {
    return this.playlistContent(playlistPageUrl(playlistId, 0))
  }

  async playlistPage(pageUrl: string): Promise<SelectedListContent> {
    playlistIdFromPageUrl(pageUrl)
    return this.playlistContent(pageUrl)
  }

  async rootlist(username: string, from: number = 0, length: number = 100): Promise<SelectedListContent> {
    const path: string = "/playlist/v2/user/" + encodeURIComponent(username) + "/rootlist?from=" + from + "&length=" + length
    const response = await this.send("GET", path, null, { "Accept": "application/x-protobuf" })
    if (response.status !== 200) throw new Error("rootlist HTTP " + response.status)
    return decodeSelectedListContent(response.body)
  }

  async resolveStorageInteractive(fileId: Bytes, format: number): Promise<{ result: number; cdnUrls: string[]; fileId: Bytes }> {
    const path = "/storage-resolve/v2/files/audio/interactive/" + format + "/" + bytesToHex(fileId)
    let response = await this.send("GET", path, null, {})
    if (response.status === 503) {
      await new Promise<void>((resolve): void => { setTimeout(resolve, 500) })
      response = await this.send("GET", path, null, {})
    }
    if (response.status !== 200) throw new Error("storage resolve HTTP " + response.status)
    return decodeStorageResolve(response.body)
  }

  async playPlayLicense(fileId: Bytes, interactivity: number, contentType: number): Promise<Bytes> {
    const info = playplayClientInfo()
    const request = encodePlayPlayLicenseRequest({
      version: info.playplayVersion,
      token: hexToBytes(info.token),
      interactivity,
      contentType,
      timestamp: Math.floor(Date.now() / 1000),
    })
    const headers: Record<string, string> = {
      "App-Platform": "Linux",
      "Spotify-App-Version": info.appVersion,
      "User-Agent": "Spotify/" + info.appVersion + " Linux/Unknown",
      "X-Client-Id": info.clientId,
      "Time-Zone": deviceTimeZone(),
      "Accept-Language": "en",
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "no-cors",
      "Sec-Fetch-Dest": "empty",
      "Priority": "u=4, i",
      "Content-Type": "application/x-www-form-urlencoded",
      "Origin": "https://" + this.host,
    }
    const response = await this.send("POST", "/playplay/v1/key/" + bytesToHex(fileId), request, headers)
    if (response.status !== 200) throw new PlayPlayStatusError(response.status, new TextDecoder().decode(response.body))
    return response.body
  }
}
