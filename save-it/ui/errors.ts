import { TelegramError } from "../telegram/errors"
import type { TelegramErrorCode } from "../telegram/errors"

export type ErrorKey =
  | "phoneTooShort"
  | "codeMissing"
  | "passwordMissing"
  | "phoneInvalid"
  | "phoneBanned"
  | "codeInvalid"
  | "codeExpired"
  | "passwordInvalid"
  | "signUpRequired"
  | "paymentRequired"
  | "apiIdInvalid"
  | "loginFailed"
  | "channelNotFound"
  | "channelNotJoined"
  | "forwardsRestricted"
  | "destinationInvalid"
  | "writeForbidden"
  | "mediaForbidden"
  | "photosForbidden"
  | "videosForbidden"
  | "topicClosed"
  | "topicDeleted"
  | "mediaExpired"
  | "mediaGone"
  | "fileTooLarge"
  | "mediaNotReuploadable"
  | "reuploadUnsupported"
  | "referenceExpired"
  | "uploadNoMedia"
  | "nothingToSave"
  | "messageNotFound"
  | "notMessageLink"
  | "sessionExpired"
  | "saveFailed"
  | "loadFailed"
  | "floodWait"
  | "installFailed"
  | "network"

export interface UiError {
  key: ErrorKey
  detail?: string
}

const DETAIL_MAX = 60

const FROM_TELEGRAM: Record<TelegramErrorCode, ErrorKey> = {
  signUpRequired: "signUpRequired",
  signInRejected: "loginFailed",
  passwordRejected: "passwordInvalid",
  peerNotFound: "channelNotJoined",
  peerForbidden: "channelNotJoined",
  notMessageLink: "notMessageLink",
  messageNotFound: "messageNotFound",
  mediaGone: "mediaGone",
  reuploadUnsupported: "reuploadUnsupported",
  referenceExpired: "referenceExpired",
  uploadNoMedia: "uploadNoMedia",
  nothingToSave: "nothingToSave",
  notLoggedIn: "sessionExpired",
}

const CONNECTIVITY: [string, ErrorKey][] = [
  ["FLOOD_WAIT", "floodWait"],
  ["npm install failed", "installFailed"],
  ["network", "network"],
  ["Connection", "network"],
]

const LOGIN_RPC: [string, ErrorKey][] = [
  ["PHONE_NUMBER_INVALID", "phoneInvalid"],
  ["PHONE_NUMBER_BANNED", "phoneBanned"],
  ["PHONE_CODE_INVALID", "codeInvalid"],
  ["PHONE_CODE_EXPIRED", "codeExpired"],
  ["PASSWORD_HASH_INVALID", "passwordInvalid"],
  ["API_ID_INVALID", "apiIdInvalid"],
  ["auth.sentCodePaymentRequired", "paymentRequired"],
]

const SAVE_RPC: [string, ErrorKey][] = [
  ["CHANNEL_PRIVATE", "channelNotJoined"],
  ["CHAT_FORWARDS_RESTRICTED", "forwardsRestricted"],
  ["content protection", "forwardsRestricted"],
  ["PEER_ID_INVALID", "destinationInvalid"],
  ["CHAT_ID_INVALID", "destinationInvalid"],
  ["CHANNEL_INVALID", "destinationInvalid"],
  ["CHAT_WRITE_FORBIDDEN", "writeForbidden"],
  ["CHAT_ADMIN_REQUIRED", "writeForbidden"],
  ["CHAT_SEND_MEDIA_FORBIDDEN", "mediaForbidden"],
  ["CHAT_SEND_PHOTOS_FORBIDDEN", "photosForbidden"],
  ["CHAT_SEND_VIDEOS_FORBIDDEN", "videosForbidden"],
  ["TOPIC_CLOSED", "topicClosed"],
  ["TOPIC_DELETED", "topicDeleted"],
  ["FILE_REFERENCE_EXPIRED", "mediaExpired"],
  ["File ref expired", "mediaExpired"],
  ["File is too large", "fileTooLarge"],
  ["MEDIA_EMPTY", "mediaNotReuploadable"],
  ["MESSAGE_ID_INVALID", "messageNotFound"],
  ["MSG_ID_INVALID", "messageNotFound"],
  ["USERNAME_NOT_OCCUPIED", "channelNotFound"],
  ["USERNAME_INVALID", "channelNotFound"],
  ["AUTH_KEY_UNREGISTERED", "sessionExpired"],
  ["SESSION_REVOKED", "sessionExpired"],
]

function classify(e: unknown, table: [string, ErrorKey][], fallback: ErrorKey): UiError {
  if (e instanceof TelegramError) return { key: FROM_TELEGRAM[e.code] }
  const s = String(e)
  for (const [needle, key] of table) if (s.includes(needle)) return { key }
  for (const [needle, key] of CONNECTIVITY) if (s.includes(needle)) return { key }
  return { key: fallback, detail: s.replace(/^\w*Error:\s*/, "").slice(0, DETAIL_MAX) }
}

export function loginErrorOf(e: unknown): UiError {
  return classify(e, LOGIN_RPC, "loginFailed")
}

export function saveErrorOf(e: unknown): UiError {
  return classify(e, SAVE_RPC, "saveFailed")
}

export function loadErrorOf(e: unknown): UiError {
  const { key } = classify(e, [], "loadFailed")
  return { key }
}
