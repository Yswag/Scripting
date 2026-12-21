import { createCipheriv, createDecipheriv, createHmac, pbkdf2Sync } from "node:crypto"
import { BaseCryptoProvider } from "@mtcute/core/utils.js"
import type { IAesCtr, ICryptoProvider, IEncryptionScheme } from "@mtcute/core/utils.js"
import {
  deflateMaxSize,
  gunzip as wasmGunzip,
  ige256Decrypt,
  ige256Encrypt,
  inflate as wasmInflate,
  sha1 as wasmSha1,
  sha256 as wasmSha256,
} from "@mtcute/wasm"
import { ensureWasm } from "./wasm"

export class ScriptingCryptoProvider extends BaseCryptoProvider implements ICryptoProvider {
  initialize(): void {
    ensureWasm()
  }

  sha1(data: Uint8Array): Uint8Array {
    return wasmSha1(data)
  }

  sha256(data: Uint8Array): Uint8Array {
    return wasmSha256(data)
  }

  pbkdf2(password: Uint8Array, salt: Uint8Array, iterations: number, keylen = 64, algo = "sha512"): Uint8Array {
    return new Uint8Array(pbkdf2Sync(password, salt, iterations, keylen, algo))
  }

  hmacSha256(data: Uint8Array, key: Uint8Array): Uint8Array {
    return new Uint8Array(createHmac("sha256", key).update(data).digest())
  }

  createAesCtr(key: Uint8Array, iv: Uint8Array, encrypt: boolean): IAesCtr {
    const cipher = encrypt
      ? createCipheriv(`aes-${key.length * 8}-ctr`, key, iv)
      : createDecipheriv(`aes-${key.length * 8}-ctr`, key, iv)
    return {
      process: (data: Uint8Array) => cipher.update(data),
    }
  }

  createAesIge(key: Uint8Array, iv: Uint8Array): IEncryptionScheme {
    return {
      encrypt: (data: Uint8Array) => ige256Encrypt(data, key, iv),
      decrypt: (data: Uint8Array) => ige256Decrypt(data, key, iv),
    }
  }

  gzip(data: Uint8Array, maxSize: number): Uint8Array | null {
    return deflateMaxSize(data, maxSize)
  }

  gunzip(data: Uint8Array): Uint8Array {
    return wasmGunzip(data)
  }

  inflate(data: Uint8Array, maxSize: number): Uint8Array {
    return wasmInflate(data, maxSize)
  }

  randomFill(buf: Uint8Array): void {
    globalThis.crypto.getRandomValues(buf)
  }
}
