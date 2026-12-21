declare interface AbortSignal {
  readonly aborted: boolean
  addEventListener(type: "abort", listener: () => void): void
  removeEventListener(type: "abort", listener: () => void): void
}

declare var crypto: {
  getRandomValues<T extends ArrayBufferView>(array: T): T
}

declare module "@fuman/net" {
  export class ConnectionClosedError extends Error {
    constructor(message?: string)
  }
}

declare module "@mtcute/core/utils.js" {
  type MaybePromise<T> = T | Promise<T>

  export interface BasicDcOption {
    ipAddress: string
    port: number
    id: number
    ipv6?: boolean
    mediaOnly?: boolean
    testMode?: boolean
  }

  export interface IEncryptionScheme {
    encrypt: (data: Uint8Array) => Uint8Array
    decrypt: (data: Uint8Array) => Uint8Array
  }

  export interface IAesCtr {
    process: (data: Uint8Array) => Uint8Array
    close?: () => void
  }

  export interface ICryptoProvider {
    initialize?: () => MaybePromise<void>
    sha1: (data: Uint8Array) => Uint8Array
    sha256: (data: Uint8Array) => Uint8Array
    pbkdf2: (password: Uint8Array, salt: Uint8Array, iterations: number, keylen?: number, algo?: string) => MaybePromise<Uint8Array>
    hmacSha256: (data: Uint8Array, key: Uint8Array) => MaybePromise<Uint8Array>
    createAesCtr: (key: Uint8Array, iv: Uint8Array, encrypt: boolean) => IAesCtr
    createAesIge: (key: Uint8Array, iv: Uint8Array) => IEncryptionScheme
    factorizePQ: (pq: Uint8Array) => MaybePromise<[Uint8Array, Uint8Array]>
    gzip: (data: Uint8Array, maxSize: number) => Uint8Array | null
    gunzip: (data: Uint8Array) => Uint8Array
    inflate: (data: Uint8Array, maxSize: number) => Uint8Array
    randomFill: (buf: Uint8Array) => void
    randomBytes: (size: number) => Uint8Array
  }

  export abstract class BaseCryptoProvider {
    abstract randomFill(buf: Uint8Array): void
    factorizePQ(pq: Uint8Array): [Uint8Array, Uint8Array]
    randomBytes(size: number): Uint8Array
  }
}

declare module "@mtcute/core" {
  import type { BasicDcOption, ICryptoProvider } from "@mtcute/core/utils.js"

  type MaybePromise<T> = T | Promise<T>

  export interface ITelegramConnection {
    readonly localAddress: unknown | null
    readonly remoteAddress: unknown | null
    read: (into: Uint8Array) => Promise<number>
    write: (bytes: Uint8Array) => Promise<void>
    close: () => void
    setup?(crypto: ICryptoProvider, log: unknown): void
  }

  export interface IPacketCodec {
    tag(): MaybePromise<Uint8Array>
    setup?(crypto: ICryptoProvider, log: unknown): void
  }

  export interface TelegramTransport {
    setup?(crypto: ICryptoProvider, log: unknown): void
    connect: (dc: BasicDcOption, abortSignal: AbortSignal) => Promise<ITelegramConnection>
    packetCodec: (dc: BasicDcOption) => IPacketCodec
  }

  export interface ICorePlatform {
    beforeExit: (fn: () => void) => () => void
    log: (color: number, level: number, tag: string, fmt: string, args: unknown[]) => void
    getDefaultLogLevel: () => number | null
    getDeviceModel: () => string
    onNetworkChanged?: (fn: (connected: boolean) => void) => () => void
    isOnline?: () => boolean
  }
}

declare module "@mtcute/core/client.js" {
  export interface TelegramClient {
    importSession(session: string): Promise<void>
    connect(): Promise<void>
  }
}

declare module "@mtcute/wasm" {
  export const SIMD_AVAILABLE: boolean
  export function initSync(module: ArrayBuffer | ArrayBufferView): void
  export function deflateMaxSize(bytes: Uint8Array, size: number): Uint8Array | null
  export function gunzip(bytes: Uint8Array): Uint8Array
  export function inflate(bytes: Uint8Array, maxSize: number): Uint8Array
  export function ige256Encrypt(data: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array
  export function ige256Decrypt(data: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array
  export function sha256(data: Uint8Array): Uint8Array
  export function sha1(data: Uint8Array): Uint8Array
}
