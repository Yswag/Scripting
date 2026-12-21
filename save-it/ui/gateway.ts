import { loadCredentials } from "../telegram/credentials"
import { isRuntimeInstalled, installRuntime } from "../telegram/runtime"
import {
  hasStoredSession,
  getUsername,
  connectWithStoredSession,
  saveSessionString,
  saveUsername,
  logOut,
} from "../telegram/session"
import {
  requestLoginCode,
  verifyLoginCode,
  getPasswordHint,
  verifyLoginPassword,
  type CodeDelivery,
} from "../telegram/login"
import { loadSaveMode, storeSaveMode, type SaveMode } from "../telegram/save-mode"
import type { TransferProgress } from "../telegram/transfer"
import {
  loadDestination,
  storeDestination,
  type Destination,
  type DestinationChoice,
  type TopicChoice,
} from "../telegram/destination"

import type { PostSummary, PostKind } from "../telegram/preview"

export type { SaveMode, TransferProgress, Destination, DestinationChoice, TopicChoice, PostSummary, PostKind }

export interface PostFound {
  summary: PostSummary
  thumbnail: (() => Promise<UIImage | null>) | null
}

export interface SentCode {
  phoneCodeHash: string
  delivery: CodeDelivery
  codeLength: number
}

export type CodeRequest = { kind: "sent"; code: SentCode } | { kind: "loggedIn"; username: string | null }

export interface TelegramGateway {
  hasSession(): boolean
  storedUsername(): string | null
  runtimeReady(): Promise<boolean>
  installRuntime(): Promise<void>
  createClient(): Promise<unknown>
  connectStored(client: unknown): Promise<void>
  connect(client: unknown): Promise<void>
  requestCode(client: unknown, phone: string): Promise<CodeRequest>
  verifyCode(client: unknown, phone: string, hash: string, code: string): Promise<{ username: string | null }>
  passwordHint(client: unknown): Promise<string | null>
  verifyPassword(client: unknown, password: string): Promise<{ username: string | null }>
  persistSession(client: unknown, username: string | null): Promise<void>
  lookupPost(client: unknown, link: string): Promise<PostFound>
  destination(): Destination | null
  setDestination(dest: Destination | null): void
  listDestinations(client: unknown): Promise<DestinationChoice[]>
  listTopics(client: unknown, choice: DestinationChoice): Promise<TopicChoice[]>
  saveMode(): SaveMode
  setSaveMode(mode: SaveMode): void
  save(
    client: unknown,
    link: string,
    mode: SaveMode,
    dest: Destination | null,
    onProgress: (p: TransferProgress) => void,
    signal: AbortSignal,
  ): Promise<{ savedId: number | null }>
  logOut(client: unknown | null): Promise<void>
}

function lastId(ids: number[]): { savedId: number | null } {
  return { savedId: ids.length ? ids[ids.length - 1]! : null }
}

export function createTelegramGateway(): TelegramGateway {
  return {
    hasSession: hasStoredSession,
    storedUsername: getUsername,
    runtimeReady: isRuntimeInstalled,
    installRuntime,
    async createClient() {
      const { createFastClient } = await import("../telegram/client")
      return createFastClient(loadCredentials())
    },
    connectStored: (client) => connectWithStoredSession(client as any),
    async connect(client) {
      await (client as any).connect()
    },
    async requestCode(client, phone) {
      const res = await requestLoginCode(client, loadCredentials(), phone)
      if (res.loggedIn) return { kind: "loggedIn", username: res.username ?? null }
      return {
        kind: "sent",
        code: {
          phoneCodeHash: res.phoneCodeHash ?? "",
          delivery: res.delivery ?? "other",
          codeLength: res.codeLength ?? 0,
        },
      }
    },
    verifyCode: verifyLoginCode,
    passwordHint: getPasswordHint,
    verifyPassword: verifyLoginPassword,
    async persistSession(client, username) {
      saveSessionString(await (client as any).exportSession())
      saveUsername(username)
    },
    async lookupPost(client, link) {
      const { lookupPost } = await import("../telegram/preview")
      const { summary, downloadThumb } = await lookupPost(client, link)
      if (!downloadThumb) return { summary, thumbnail: null }
      return {
        summary,
        thumbnail: async () => {
          const data = Data.fromUint8Array(await downloadThumb())
          return data ? UIImage.fromData(data) : null
        },
      }
    },
    destination: loadDestination,
    setDestination: storeDestination,
    async listDestinations(client) {
      const { listDestinations } = await import("../telegram/destination")
      return listDestinations(client)
    },
    async listTopics(client, choice) {
      const { listTopics } = await import("../telegram/destination")
      return listTopics(client, choice)
    },
    saveMode: loadSaveMode,
    setSaveMode: storeSaveMode,
    async save(client, link, mode, dest, onProgress, signal) {
      if (mode === "reupload") {
        const { reuploadLink } = await import("../telegram/transfer")
        const outcome = await reuploadLink(client, link, dest, onProgress, signal)
        const { persistDcKeys } = await import("../telegram/dc-keys")
        await persistDcKeys(client).catch(() => {})
        return lastId(outcome.savedIds)
      }
      if (mode === "reference") {
        const { reuseLink } = await import("../telegram/reuse")
        return lastId((await reuseLink(client, link, dest)).savedIds)
      }
      const { forwardLink } = await import("../telegram/actions")
      return lastId((await forwardLink(client, link, dest)).savedIds)
    },
    logOut,
  }
}
