import { ProtoReader, ProtoWriter, readBytes, readString, zigzag32 } from "./wire"

export interface AudioFileInfo {
  fileId: Uint8Array
  format: number
}

export interface ImageInfo {
  fileId: Uint8Array
  width: number
  height: number
}

export interface DateInfo {
  year: number
  month: number
  day: number
}

export interface ExternalIdInfo {
  type: string
  id: string
}

export interface ArtistInfo {
  gid: Uint8Array
  name: string
}

export interface ArtistWithRoleInfo {
  artistName: string
  role: number
}

export interface CopyrightInfo {
  text: string
}

export interface ShowInfo {
  gid: Uint8Array
  name: string
  description: string
  publisher: string
  coverImage: ImageInfo[]
  copyright: string
}

export interface EpisodeInfo {
  gid: Uint8Array
  name: string
  duration: number
  audio: AudioFileInfo[]
  description: string
  number: number
  publishTime: DateInfo | null
  coverImage: ImageInfo[]
  language: string
  explicit: boolean
  show: ShowInfo | null
  videos: Uint8Array[]
  externalUrl: string
}

export interface TrackInfo {
  gid: Uint8Array
  name: string
  album: AlbumInfo | null
  artists: ArtistInfo[]
  number: number
  discNumber: number
  duration: number
  externalIds: ExternalIdInfo[]
  files: AudioFileInfo[]
  hasLyrics: boolean
  originalTitle: string
  versionTitle: string
  composers: string[]
  canonicalUri: string
  originalVideos: Uint8Array[]
  audioFormats: Uint8Array[]
}

export interface DiscInfo {
  number: number
  name: string
  tracks: TrackInfo[]
}

export interface AlbumInfo {
  gid: Uint8Array
  name: string
  artists: ArtistInfo[]
  type: number
  label: string
  date: DateInfo | null
  cover: ImageInfo[]
  coverGroup: ImageInfo[]
  externalIds: ExternalIdInfo[]
  discs: DiscInfo[]
  copyright: string[]
}

export interface ArtistAlbumGroup {
  albums: AlbumInfo[]
}

export interface ArtistInfoFull {
  gid: Uint8Array
  name: string
  portrait: ImageInfo[]
  portraitGroup: ImageInfo[]
  topTracks: TrackInfo[]
  albumGroup: ArtistAlbumGroup[]
  singleGroup: ArtistAlbumGroup[]
  compilationGroup: ArtistAlbumGroup[]
  appearsOnGroup: ArtistAlbumGroup[]
}

export interface ExtendedAudioFileInfo {
  file: AudioFileInfo
  averageBitrate: number
}

function decodeAudioFile(bytes: Uint8Array): AudioFileInfo {
  const result: AudioFileInfo = { fileId: new Uint8Array(0), format: 0 }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.fileId = readBytes(field)
    else if (field.field === 2 && field.int !== undefined) result.format = Number(field.int)
  }
  return result
}

function decodeImage(bytes: Uint8Array): ImageInfo {
  const result: ImageInfo = { fileId: new Uint8Array(0), width: 0, height: 0 }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.fileId = readBytes(field)
    else if (field.field === 3 && field.int !== undefined) result.width = zigzag32(field.int)
    else if (field.field === 4 && field.int !== undefined) result.height = zigzag32(field.int)
  }
  return result
}

function decodeImageGroup(bytes: Uint8Array): ImageInfo[] {
  const images: ImageInfo[] = []
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1 && field.bytes !== undefined) images.push(decodeImage(field.bytes))
  }
  return images
}

function decodeDate(bytes: Uint8Array): DateInfo {
  const result: DateInfo = { year: 0, month: 0, day: 0 }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.int === undefined) continue
    if (field.field === 1) result.year = zigzag32(field.int)
    else if (field.field === 2) result.month = zigzag32(field.int)
    else if (field.field === 3) result.day = zigzag32(field.int)
  }
  return result
}

function decodeExternalId(bytes: Uint8Array): ExternalIdInfo {
  const result: ExternalIdInfo = { type: "", id: "" }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.type = readString(field)
    else if (field.field === 2) result.id = readString(field)
  }
  return result
}

function decodeArtist(bytes: Uint8Array): ArtistInfo {
  const result: ArtistInfo = { gid: new Uint8Array(0), name: "" }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.gid = readBytes(field)
    else if (field.field === 2) result.name = readString(field)
  }
  return result
}

function decodeArtistWithRole(bytes: Uint8Array): ArtistWithRoleInfo {
  const result: ArtistWithRoleInfo = { artistName: "", role: 0 }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 2) result.artistName = readString(field)
    else if (field.field === 3 && field.int !== undefined) result.role = Number(field.int)
  }
  return result
}

function decodeCopyrightList(bytes: Uint8Array): string[] {
  const texts: string[] = []
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 2) texts.push(readString(field))
  }
  return texts
}

function decodeShow(bytes: Uint8Array): ShowInfo {
  const result: ShowInfo = { gid: new Uint8Array(0), name: "", description: "", publisher: "", coverImage: [], copyright: "" }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.gid = readBytes(field)
    else if (field.field === 2) result.name = readString(field)
    else if (field.field === 64) result.description = readString(field)
    else if (field.field === 66) result.publisher = readString(field)
    else if (field.field === 69 && field.bytes !== undefined) result.coverImage = decodeImageGroup(field.bytes)
    else if (field.field === 71 && field.bytes !== undefined) {
      const texts = decodeCopyrightList(field.bytes)
      if (texts.length > 0) result.copyright = texts.join("; ")
    }
  }
  return result
}

export function decodeTrack(bytes: Uint8Array): TrackInfo {
  const result: TrackInfo = {
    gid: new Uint8Array(0),
    name: "",
    album: null,
    artists: [],
    number: 0,
    discNumber: 0,
    duration: 0,
    externalIds: [],
    files: [],
    hasLyrics: false,
    originalTitle: "",
    versionTitle: "",
    composers: [],
    canonicalUri: "",
    originalVideos: [],
    audioFormats: [],
  }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.gid = readBytes(field)
    else if (field.field === 2) result.name = readString(field)
    else if (field.field === 3 && field.bytes !== undefined) result.album = decodeAlbum(field.bytes)
    else if (field.field === 4 && field.bytes !== undefined) result.artists.push(decodeArtist(field.bytes))
    else if (field.field === 5 && field.int !== undefined) result.number = zigzag32(field.int)
    else if (field.field === 6 && field.int !== undefined) result.discNumber = zigzag32(field.int)
    else if (field.field === 7 && field.int !== undefined) result.duration = zigzag32(field.int)
    else if (field.field === 10 && field.bytes !== undefined) result.externalIds.push(decodeExternalId(field.bytes))
    else if (field.field === 12 && field.bytes !== undefined) result.files.push(decodeAudioFile(field.bytes))
    else if (field.field === 18 && field.int !== undefined) result.hasLyrics = field.int !== 0n
    else if (field.field === 27) result.originalTitle = readString(field)
    else if (field.field === 28) result.versionTitle = readString(field)
    else if (field.field === 32 && field.bytes !== undefined) {
      const credit = decodeArtistWithRole(field.bytes)
      if (credit.role === 5 && credit.artistName !== "") result.composers.push(credit.artistName)
    } else if (field.field === 36) result.canonicalUri = readString(field)
    else if (field.field === 38 && field.bytes !== undefined) {
      const video = new ProtoReader(field.bytes)
      for (let item = video.next(); item !== null; item = video.next()) {
        if (item.field === 1) result.originalVideos.push(readBytes(item))
      }
    } else if (field.field === 41 && field.bytes !== undefined) result.audioFormats.push(field.bytes)
  }
  return result
}

function decodeDisc(bytes: Uint8Array): DiscInfo {
  const result: DiscInfo = { number: 0, name: "", tracks: [] }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1 && field.int !== undefined) result.number = zigzag32(field.int)
    else if (field.field === 2) result.name = readString(field)
    else if (field.field === 3 && field.bytes !== undefined) result.tracks.push(decodeTrack(field.bytes))
  }
  return result
}

export function decodeAlbum(bytes: Uint8Array): AlbumInfo {
  const result: AlbumInfo = {
    gid: new Uint8Array(0),
    name: "",
    artists: [],
    type: 0,
    label: "",
    date: null,
    cover: [],
    coverGroup: [],
    externalIds: [],
    discs: [],
    copyright: [],
  }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.gid = readBytes(field)
    else if (field.field === 2) result.name = readString(field)
    else if (field.field === 3 && field.bytes !== undefined) result.artists.push(decodeArtist(field.bytes))
    else if (field.field === 4 && field.int !== undefined) result.type = Number(field.int)
    else if (field.field === 5) result.label = readString(field)
    else if (field.field === 6 && field.bytes !== undefined) result.date = decodeDate(field.bytes)
    else if (field.field === 9 && field.bytes !== undefined) result.cover.push(decodeImage(field.bytes))
    else if (field.field === 10 && field.bytes !== undefined) result.externalIds.push(decodeExternalId(field.bytes))
    else if (field.field === 11 && field.bytes !== undefined) result.discs.push(decodeDisc(field.bytes))
    else if (field.field === 13 && field.bytes !== undefined) {
      const text = decodeCopyrightList(field.bytes)
      if (text.length > 0) result.copyright.push(text[0])
    } else if (field.field === 17 && field.bytes !== undefined) result.coverGroup = decodeImageGroup(field.bytes)
  }
  return result
}

function decodeAlbumGroup(bytes: Uint8Array): ArtistAlbumGroup {
  const group: ArtistAlbumGroup = { albums: [] }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1 && field.bytes !== undefined) group.albums.push(decodeAlbum(field.bytes))
  }
  return group
}

function decodeTopTracks(bytes: Uint8Array): TrackInfo[] {
  const tracks: TrackInfo[] = []
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 2 && field.bytes !== undefined) tracks.push(decodeTrack(field.bytes))
  }
  return tracks
}

export function decodeArtistFull(bytes: Uint8Array): ArtistInfoFull {
  const result: ArtistInfoFull = {
    gid: new Uint8Array(0),
    name: "",
    portrait: [],
    portraitGroup: [],
    topTracks: [],
    albumGroup: [],
    singleGroup: [],
    compilationGroup: [],
    appearsOnGroup: [],
  }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.gid = readBytes(field)
    else if (field.field === 2) result.name = readString(field)
    else if (field.field === 3 && field.bytes !== undefined) result.portrait.push(decodeImage(field.bytes))
    else if (field.field === 4 && field.bytes !== undefined) result.topTracks.push(...decodeTopTracks(field.bytes))
    else if (field.field === 5 && field.bytes !== undefined) result.albumGroup.push(decodeAlbumGroup(field.bytes))
    else if (field.field === 6 && field.bytes !== undefined) result.singleGroup.push(decodeAlbumGroup(field.bytes))
    else if (field.field === 7 && field.bytes !== undefined) result.compilationGroup.push(decodeAlbumGroup(field.bytes))
    else if (field.field === 8 && field.bytes !== undefined) result.appearsOnGroup.push(decodeAlbumGroup(field.bytes))
    else if (field.field === 17 && field.bytes !== undefined) result.portraitGroup = decodeImageGroup(field.bytes)
  }
  return result
}

export function decodeEpisode(bytes: Uint8Array): EpisodeInfo {
  const result: EpisodeInfo = {
    gid: new Uint8Array(0),
    name: "",
    duration: 0,
    audio: [],
    description: "",
    number: 0,
    publishTime: null,
    coverImage: [],
    language: "",
    explicit: false,
    show: null,
    videos: [],
    externalUrl: "",
  }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.gid = readBytes(field)
    else if (field.field === 2) result.name = readString(field)
    else if (field.field === 7 && field.int !== undefined) result.duration = zigzag32(field.int)
    else if (field.field === 12 && field.bytes !== undefined) result.audio.push(decodeAudioFile(field.bytes))
    else if (field.field === 64) result.description = readString(field)
    else if (field.field === 65 && field.int !== undefined) result.number = zigzag32(field.int)
    else if (field.field === 66 && field.bytes !== undefined) result.publishTime = decodeDate(field.bytes)
    else if (field.field === 68 && field.bytes !== undefined) result.coverImage = decodeImageGroup(field.bytes)
    else if (field.field === 69) result.language = readString(field)
    else if (field.field === 70 && field.int !== undefined) result.explicit = field.int !== 0n
    else if (field.field === 71 && field.bytes !== undefined) result.show = decodeShow(field.bytes)
    else if (field.field === 72 && field.bytes !== undefined) {
      const video = new ProtoReader(field.bytes)
      for (let item = video.next(); item !== null; item = video.next()) {
        if (item.field === 1) result.videos.push(readBytes(item))
      }
    } else if (field.field === 83) result.externalUrl = readString(field)
  }
  return result
}

export function decodeAudioFilesExtension(bytes: Uint8Array): ExtendedAudioFileInfo[] {
  const files: ExtendedAudioFileInfo[] = []
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field !== 1 || field.bytes === undefined) continue
    const entry: ExtendedAudioFileInfo = { file: { fileId: new Uint8Array(0), format: 0 }, averageBitrate: 0 }
    const entryReader = new ProtoReader(field.bytes)
    for (let item = entryReader.next(); item !== null; item = entryReader.next()) {
      if (item.field === 1 && item.bytes !== undefined) entry.file = decodeAudioFile(item.bytes)
      else if (item.field === 4 && item.int !== undefined) entry.averageBitrate = Number(item.int)
    }
    files.push(entry)
  }
  return files
}

export function decodeStorageResolve(bytes: Uint8Array): { result: number; cdnUrls: string[]; fileId: Uint8Array } {
  const response: { result: number; cdnUrls: string[]; fileId: Uint8Array } = {
    result: 0,
    cdnUrls: [],
    fileId: new Uint8Array(0),
  }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1 && field.int !== undefined) response.result = Number(field.int)
    else if (field.field === 2) response.cdnUrls.push(readString(field))
    else if (field.field === 4) response.fileId = readBytes(field)
  }
  return response
}

export interface PlayPlayLicenseRequestOptions {
  version: number
  token: Uint8Array
  interactivity: number
  contentType: number
  timestamp: number
}

export function encodePlayPlayLicenseRequest(options: PlayPlayLicenseRequestOptions): Uint8Array {
  const writer = new ProtoWriter()
  writer.varintField(1, options.version)
  writer.bytesField(2, options.token)
  writer.varintField(4, options.interactivity)
  writer.varintField(5, options.contentType)
  writer.varintField(6, options.timestamp)
  return writer.finish()
}
