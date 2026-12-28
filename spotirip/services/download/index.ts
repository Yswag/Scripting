export { downloadTrack } from "./track"
export type { DownloadProgress, DownloadStage, DownloadTrackOptions, DownloadTrackResult } from "./track"
export { audioBitrate, audioCandidates, audioDescription, audioExtension, formatName } from "./candidates"
export type { AudioQuality } from "./candidates"
export {
  DEFAULT_TEMPLATE,
  TEMPLATE_PARAMETERS,
  renderEpisodePath,
  renderOutputPath,
  renderTemplate,
  resolveOutputPath,
  safeName,
  unknownTemplateParameters,
} from "./paths"
export type { DuplicateMode, OutputPathResolution, RenderPathOptions, TemplateParameter, TemplateValues } from "./paths"
export { NOT_STARTED_ERROR, RATE_LIMITED_MESSAGE, buildDuplicateIndex, downloadTracks, planLinks, resolveLinks, trackLink } from "./batch"
export type { BatchPlaylistResult, BatchTrackResult, DownloadTracksOptions, DownloadTracksResult, ResolvedLinks } from "./batch"
export {
  DEFAULT_PACING,
  PACING_LIMITS,
  PACING_LONG_WAIT_LABEL,
  PACING_WAIT_LABEL,
  formatWait,
  normalizePacing,
  pacingDelayMs,
  pacingLabel,
  stepPacing,
  waitForPacing,
} from "./pacing"
export type { PacingLimit, PacingNumber, PacingOptions, PacingPlan } from "./pacing"
export {
  NO_CURRENT_TRACK_ID,
  RELINK_DURATION_TOLERANCE,
  RELINK_HINT,
  currentTrackLink,
  findCurrentTrackLink,
  isRateLimitedError,
  normalizeTrackName,
  refusedKind,
  relinkTrigger,
  sameRecording,
  trackISRC,
} from "./relink"
export type { RefusalKind } from "./relink"
export { downloadPlaylistCover, playlistCoverUrl, relativePath, renderM3U, savePlaylist, writeM3U } from "./playlist-output"
export type { M3UResult, PlaylistOutputInfo, SavePlaylistOptions, SavedPlaylist } from "./playlist-output"
export { EPISODE_ALBUM_TYPE_PODCAST, NO_EPISODE_AUDIO_FORMAT, downloadEpisode, episodeTrack, isClearAudioFormat, supportedEpisodeAudio } from "./episode"
