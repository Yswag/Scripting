import type { CodeDelivery } from "../../telegram/login"
import type { Connection, LoginStep } from "../store"
import type { ErrorKey } from "../errors"
import type { PostKind, SaveMode } from "../gateway"

export interface Messages {
  appName: string
  detailSeparator: string
  header: {
    settings: string
  }
  login: {
    steps: Record<LoginStep, { eyebrow: string; headline: string; cta: string }>
    delivery: Record<CodeDelivery, string>
    passwordHint: (hint: string) => string
    sending: string
    verifying: string
    signingIn: string
    changePhone: string
    resendCode: string
  }
  main: {
    connection: Record<Connection, string>
    link: {
      notTelegram: string
      invite: string
      peer: string
      publicChannel: string
      privateChannel: string
      post: (id: number) => string
      topic: (id: number) => string
      comment: (id: number) => string
    }
    cta: {
      idle: string
      waiting: string
      saving: string
      cancelling: string
      uploading: (percent: number) => string
    }
    paste: string
    cancel: string
    savedToDestination: string
    savedToSavedMessages: string
    seal: string
    sealLabel: string
    post: {
      kind: Record<PostKind, string>
      count: (n: number) => string
    }
  }
  settings: {
    title: string
    done: string
    account: string
    loggedIn: string
    notLoggedIn: string
    switchAccount: string
    logOut: string
    loggingOut: string
    cancel: string
    destination: string
    saveMode: string
    forward: string
    reference: string
    reupload: string
    saveModeHint: Record<SaveMode, string>
    credentials: string
    customCredentials: string
    builtinCredentials: string
    useCustomCredentials: string
    saveCredentials: string
    apiIdDigitsOnly: string
    credentialsSaved: string
  }
  picker: {
    title: string
    back: string
    retry: string
    noTopic: string
  }
  savedMessages: string
  errors: Record<ErrorKey, string>
}
