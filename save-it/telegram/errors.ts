export type TelegramErrorCode =
  | "signUpRequired"
  | "signInRejected"
  | "passwordRejected"
  | "peerNotFound"
  | "peerForbidden"
  | "notMessageLink"
  | "messageNotFound"
  | "mediaGone"
  | "reuploadUnsupported"
  | "referenceExpired"
  | "uploadNoMedia"
  | "nothingToSave"
  | "notLoggedIn"

export class TelegramError extends Error {
  constructor(
    readonly code: TelegramErrorCode,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = "TelegramError"
  }
}
