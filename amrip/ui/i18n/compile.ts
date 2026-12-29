import { zhHant, type Strings } from "./zh-hant"

export type MissingKind = "cover" | "lyrics" | "tags"

export interface PluralForms {
  "=1"?: string
  zero?: string
  one?: string
  two?: string
  few?: string
  many?: string
  other: string
}

export type PluralText = string | PluralForms

export interface RawLocalePack {
  common?: Partial<Record<keyof Strings["common"], string>>
  tabs?: Partial<Record<keyof Strings["tabs"], string>>
  leave?: {
    downloading?: PluralText
    minimize?: string
    cancelAndClose?: string
  }
  login?: {
    title?: string
    account?: string
    password?: string
    code?: string
    wrongCredentials?: string
    wrongCode?: string
    refused?: string
    refusedCode?: string
    unavailable?: string
  }
  browse?: Partial<Record<keyof Strings["browse"], string>>
  collection?: {
    songs?: PluralText
    download?: PluralText
    selected?: PluralText
    select?: string
    selectAll?: string
    deselectAll?: string
    unavailable?: string
  }
  artist?: Partial<Record<keyof Strings["artist"], string>>
  library?: Partial<Record<keyof Strings["library"], string>>
  types?: Partial<Record<keyof Strings["types"], string>>
  search?: {
    song?: string
    album?: string
    artist?: string
    playlist?: string
    nothing?: string
  }
  media?: Partial<Record<keyof Strings["media"], string>>
  downloads?: {
    empty?: string
    retryAll?: string
    clearFailed?: string
    share?: string
    delete?: string
    confirmDelete?: PluralText
    confirmDeleteSelected?: PluralText
    deleteFailed?: PluralText
    sort?: string
    orders?: Partial<Record<keyof Strings["downloads"]["orders"], string>>
    cancelAll?: string
    musicVideo?: string
    unavailable?: string
    unknown?: string
    exists?: string
    missing?: string
    missingSeparator?: string
    missingKinds?: Partial<Record<MissingKind, string>>
    substitute?: string
  }
  settings?: {
    title?: string
    quality?: string
    lossless?: string
    atmos?: string
    high?: string
    low?: string
    ask?: string
    concurrency?: string
    concurrent?: PluralText
    overwrite?: string
    lyrics?: string
    embed?: string
    file?: string
    off?: string
    output?: string
    outputUnavailable?: string
    resetOutput?: string
    plainText?: string
    wordByWord?: string
    region?: string
    followAccount?: string
    followAccountRegion?: string
    playback?: string
    language?: string
    followSystem?: string
    logout?: string
    loggingOut?: string
    confirmLogout?: string
  }
  errors?: {
    launch?: string
    engine?: string
    decrypt?: string
    offline?: string
    timeout?: string
    storage?: string
    output?: string
    session?: string
    tooMany?: string
    busy?: string
    isrc?: string
    region?: string
    link?: string
    audio?: string
    quality?: string
    device?: string
    interrupted?: string
    other?: string
  }
}

function textOf(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback
}

function isPluralText(value: unknown): value is PluralText {
  if (typeof value === "string") return value.length > 0
  if (typeof value !== "object" || value === null) return false
  const other = (value as Record<string, unknown>).other
  return typeof other === "string" && other.length > 0
}

function makePluralRules(locale: string): Intl.PluralRules {
  try {
    return new Intl.PluralRules(locale)
  } catch {
    return new Intl.PluralRules("en-US")
  }
}

function selectPlural(text: PluralText, count: number, rules: Intl.PluralRules): string {
  if (typeof text === "string") return text
  if (count === 1 && typeof text["=1"] === "string" && text["=1"].length > 0) return text["=1"]
  if (count === 0 && typeof text.zero === "string" && text.zero.length > 0) return text.zero
  const category = rules.select(count)
  const picked = text[category]
  return typeof picked === "string" && picked.length > 0 ? picked : text.other
}

function interpolate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match: string, key: string): string => {
    const value = values[key]
    return value === undefined ? match : String(value)
  })
}

function countFn(raw: unknown, rules: Intl.PluralRules, fallback: (count: number) => string): (count: number) => string {
  if (!isPluralText(raw)) return fallback
  return (count: number): string => interpolate(selectPlural(raw, count, rules), { count })
}

function stringFn(raw: unknown, key: string, fallback: (value: string) => string): (value: string) => string {
  if (typeof raw !== "string" || raw.length === 0) return fallback
  return (value: string): string => interpolate(raw, { [key]: value })
}

export function compilePack(raw: RawLocalePack | null | undefined, locale: string, fallback: Strings = zhHant): Strings {
  if (raw === null || raw === undefined || typeof raw !== "object") return fallback
  const rules = makePluralRules(locale)
  const common = raw.common
  const tabs = raw.tabs
  const leave = raw.leave
  const login = raw.login
  const browse = raw.browse
  const collection = raw.collection
  const artist = raw.artist
  const library = raw.library
  const types = raw.types
  const search = raw.search
  const media = raw.media
  const downloads = raw.downloads
  const settings = raw.settings
  const errors = raw.errors

  const confirmDelete = isPluralText(downloads?.confirmDelete)
    ? (title: string, count: number): string => interpolate(selectPlural(downloads.confirmDelete as PluralText, count, rules), { title, count })
    : fallback.downloads.confirmDelete

  const missingTemplate = downloads?.missing
  const missing: Strings["downloads"]["missing"] = typeof missingTemplate === "string" && missingTemplate.length > 0
    ? (kinds: MissingKind[]): string => {
        const names: Record<MissingKind, string> = {
          cover: textOf(downloads?.missingKinds?.cover, "封面"),
          lyrics: textOf(downloads?.missingKinds?.lyrics, "歌詞"),
          tags: textOf(downloads?.missingKinds?.tags, "標籤"),
        }
        const sep = typeof downloads?.missingSeparator === "string" && downloads.missingSeparator.length > 0 ? downloads.missingSeparator : "、"
        return interpolate(missingTemplate, { items: kinds.map(kind => names[kind]).join(sep) })
      }
    : fallback.downloads.missing

  const refusedPlain = login?.refused
  const refusedCode = login?.refusedCode
  const refused: Strings["login"]["refused"] = (code: string | null): string => {
    if (code === null) return typeof refusedPlain === "string" && refusedPlain.length > 0 ? refusedPlain : fallback.login.refused(null)
    if (typeof refusedCode === "string" && refusedCode.length > 0) return interpolate(refusedCode, { code })
    if (typeof refusedPlain === "string" && refusedPlain.length > 0) return `${refusedPlain} (${code})`
    return fallback.login.refused(code)
  }

  const followPlain = settings?.followAccount
  const followRegion = settings?.followAccountRegion
  const followAccount: Strings["settings"]["followAccount"] = (region: string | null): string => {
    if (region === null) return typeof followPlain === "string" && followPlain.length > 0 ? followPlain : fallback.settings.followAccount(null)
    if (typeof followRegion === "string" && followRegion.length > 0) return interpolate(followRegion, { region })
    if (typeof followPlain === "string" && followPlain.length > 0) return `${followPlain} (${region})`
    return fallback.settings.followAccount(region)
  }

  return {
    common: {
      close: textOf(common?.close, fallback.common.close),
      retry: textOf(common?.retry, fallback.common.retry),
      cancel: textOf(common?.cancel, fallback.common.cancel),
      done: textOf(common?.done, fallback.common.done),
      more: textOf(common?.more, fallback.common.more),
      failed: textOf(common?.failed, fallback.common.failed),
      expand: textOf(common?.expand, fallback.common.expand),
      collapse: textOf(common?.collapse, fallback.common.collapse),
    },
    tabs: {
      browse: textOf(tabs?.browse, fallback.tabs.browse),
      library: textOf(tabs?.library, fallback.tabs.library),
      downloads: textOf(tabs?.downloads, fallback.tabs.downloads),
      search: textOf(tabs?.search, fallback.tabs.search),
    },
    leave: {
      downloading: countFn(leave?.downloading, rules, fallback.leave.downloading),
      minimize: textOf(leave?.minimize, fallback.leave.minimize),
      cancelAndClose: textOf(leave?.cancelAndClose, fallback.leave.cancelAndClose),
    },
    login: {
      title: textOf(login?.title, fallback.login.title),
      account: textOf(login?.account, fallback.login.account),
      password: textOf(login?.password, fallback.login.password),
      code: textOf(login?.code, fallback.login.code),
      wrongCredentials: textOf(login?.wrongCredentials, fallback.login.wrongCredentials),
      wrongCode: textOf(login?.wrongCode, fallback.login.wrongCode),
      refused,
      unavailable: textOf(login?.unavailable, fallback.login.unavailable),
    },
    browse: {
      new: textOf(browse?.new, fallback.browse.new),
      recommended: textOf(browse?.recommended, fallback.browse.recommended),
      charts: textOf(browse?.charts, fallback.browse.charts),
    },
    collection: {
      songs: countFn(collection?.songs, rules, fallback.collection.songs),
      download: countFn(collection?.download, rules, fallback.collection.download),
      selected: countFn(collection?.selected, rules, fallback.collection.selected),
      select: textOf(collection?.select, fallback.collection.select),
      selectAll: textOf(collection?.selectAll, fallback.collection.selectAll),
      deselectAll: textOf(collection?.deselectAll, fallback.collection.deselectAll),
      unavailable: textOf(collection?.unavailable, fallback.collection.unavailable),
    },
    artist: {
      topSongs: textOf(artist?.topSongs, fallback.artist.topSongs),
      albums: textOf(artist?.albums, fallback.artist.albums),
      singles: textOf(artist?.singles, fallback.artist.singles),
      live: textOf(artist?.live, fallback.artist.live),
      compilations: textOf(artist?.compilations, fallback.artist.compilations),
      allAlbums: textOf(artist?.allAlbums, fallback.artist.allAlbums),
      showAll: textOf(artist?.showAll, fallback.artist.showAll),
      showLess: textOf(artist?.showLess, fallback.artist.showLess),
    },
    library: {
      playlists: textOf(library?.playlists, fallback.library.playlists),
      albums: textOf(library?.albums, fallback.library.albums),
      songs: textOf(library?.songs, fallback.library.songs),
      noPlaylists: textOf(library?.noPlaylists, fallback.library.noPlaylists),
      noAlbums: textOf(library?.noAlbums, fallback.library.noAlbums),
      noSongs: textOf(library?.noSongs, fallback.library.noSongs),
    },
    types: {
      artist: textOf(types?.artist, fallback.types.artist),
      album: textOf(types?.album, fallback.types.album),
      playlist: textOf(types?.playlist, fallback.types.playlist),
      song: textOf(types?.song, fallback.types.song),
      video: textOf(types?.video, fallback.types.video),
    },
    search: {
      song: textOf(search?.song, fallback.search.song),
      album: textOf(search?.album, fallback.search.album),
      artist: textOf(search?.artist, fallback.search.artist),
      playlist: textOf(search?.playlist, fallback.search.playlist),
      nothing: stringFn(search?.nothing, "term", fallback.search.nothing),
    },
    media: {
      download: textOf(media?.download, fallback.media.download),
      cancel: textOf(media?.cancel, fallback.media.cancel),
      downloaded: textOf(media?.downloaded, fallback.media.downloaded),
      retry: textOf(media?.retry, fallback.media.retry),
      again: textOf(media?.again, fallback.media.again),
      play: textOf(media?.play, fallback.media.play),
      pause: textOf(media?.pause, fallback.media.pause),
      next: textOf(media?.next, fallback.media.next),
      idle: textOf(media?.idle, fallback.media.idle),
      goToAlbum: textOf(media?.goToAlbum, fallback.media.goToAlbum),
      stopPlaying: textOf(media?.stopPlaying, fallback.media.stopPlaying),
    },
    downloads: {
      empty: textOf(downloads?.empty, fallback.downloads.empty),
      retryAll: textOf(downloads?.retryAll, fallback.downloads.retryAll),
      clearFailed: textOf(downloads?.clearFailed, fallback.downloads.clearFailed),
      share: textOf(downloads?.share, fallback.downloads.share),
      delete: textOf(downloads?.delete, fallback.downloads.delete),
      confirmDelete,
      confirmDeleteSelected: countFn(downloads?.confirmDeleteSelected, rules, fallback.downloads.confirmDeleteSelected),
      deleteFailed: countFn(downloads?.deleteFailed, rules, fallback.downloads.deleteFailed),
      sort: textOf(downloads?.sort, fallback.downloads.sort),
      orders: {
        recent: textOf(downloads?.orders?.recent, fallback.downloads.orders.recent),
        artist: textOf(downloads?.orders?.artist, fallback.downloads.orders.artist),
        size: textOf(downloads?.orders?.size, fallback.downloads.orders.size),
      },
      cancelAll: textOf(downloads?.cancelAll, fallback.downloads.cancelAll),
      musicVideo: textOf(downloads?.musicVideo, fallback.downloads.musicVideo),
      unavailable: textOf(downloads?.unavailable, fallback.downloads.unavailable),
      unknown: textOf(downloads?.unknown, fallback.downloads.unknown),
      exists: textOf(downloads?.exists, fallback.downloads.exists),
      missing,
      substitute: stringFn(downloads?.substitute, "album", fallback.downloads.substitute),
    },
    settings: {
      title: textOf(settings?.title, fallback.settings.title),
      quality: textOf(settings?.quality, fallback.settings.quality),
      lossless: textOf(settings?.lossless, fallback.settings.lossless),
      atmos: textOf(settings?.atmos, fallback.settings.atmos),
      high: textOf(settings?.high, fallback.settings.high),
      low: textOf(settings?.low, fallback.settings.low),
      ask: textOf(settings?.ask, fallback.settings.ask),
      concurrency: textOf(settings?.concurrency, fallback.settings.concurrency),
      concurrent: countFn(settings?.concurrent, rules, fallback.settings.concurrent),
      overwrite: textOf(settings?.overwrite, fallback.settings.overwrite),
      lyrics: textOf(settings?.lyrics, fallback.settings.lyrics),
      embed: textOf(settings?.embed, fallback.settings.embed),
      file: textOf(settings?.file, fallback.settings.file),
      off: textOf(settings?.off, fallback.settings.off),
      output: textOf(settings?.output, fallback.settings.output),
      outputUnavailable: textOf(settings?.outputUnavailable, fallback.settings.outputUnavailable),
      resetOutput: textOf(settings?.resetOutput, fallback.settings.resetOutput),
      plainText: textOf(settings?.plainText, fallback.settings.plainText),
      wordByWord: stringFn(settings?.wordByWord, "format", fallback.settings.wordByWord),
      region: textOf(settings?.region, fallback.settings.region),
      followAccount,
      playback: textOf(settings?.playback, fallback.settings.playback),
      language: textOf(settings?.language, fallback.settings.language),
      followSystem: textOf(settings?.followSystem, fallback.settings.followSystem),
      logout: textOf(settings?.logout, fallback.settings.logout),
      loggingOut: textOf(settings?.loggingOut, fallback.settings.loggingOut),
      confirmLogout: textOf(settings?.confirmLogout, fallback.settings.confirmLogout),
    },
    errors: {
      launch: textOf(errors?.launch, fallback.errors.launch),
      engine: textOf(errors?.engine, fallback.errors.engine),
      decrypt: textOf(errors?.decrypt, fallback.errors.decrypt),
      offline: textOf(errors?.offline, fallback.errors.offline),
      timeout: textOf(errors?.timeout, fallback.errors.timeout),
      storage: textOf(errors?.storage, fallback.errors.storage),
      output: textOf(errors?.output, fallback.errors.output),
      session: textOf(errors?.session, fallback.errors.session),
      tooMany: textOf(errors?.tooMany, fallback.errors.tooMany),
      busy: textOf(errors?.busy, fallback.errors.busy),
      isrc: textOf(errors?.isrc, fallback.errors.isrc),
      region: textOf(errors?.region, fallback.errors.region),
      link: textOf(errors?.link, fallback.errors.link),
      audio: textOf(errors?.audio, fallback.errors.audio),
      quality: textOf(errors?.quality, fallback.errors.quality),
      device: textOf(errors?.device, fallback.errors.device),
      interrupted: textOf(errors?.interrupted, fallback.errors.interrupted),
      other: stringFn(errors?.other, "message", fallback.errors.other),
    },
  }
}
