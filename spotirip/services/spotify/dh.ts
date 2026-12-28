import { DH_PRIME_HEX, SERVER_SIGNATURE_MODULUS_HEX } from "./constants"
import { bigIntToBytesFixed, bigIntToBytesMinimal, bytesToBigInt, hexToBytes, modPow, randomBytes, sha1, type Bytes } from "./crypto"

const DH_PRIME: bigint = BigInt("0x" + DH_PRIME_HEX)
const DH_GENERATOR: bigint = 2n
const RSA_EXPONENT: bigint = 65537n
const SHA1_DIGEST_INFO: Bytes = hexToBytes("3021300906052b0e03021a05000414")

export class DiffieHellman {
  readonly privateKey: bigint
  readonly publicKey: bigint
  private sharedSecret: bigint = 0n

  constructor() {
    const privateKeyData: Bytes = randomBytes(95)
    this.privateKey = bytesToBigInt(privateKeyData)
    this.publicKey = modPow(DH_GENERATOR, this.privateKey, DH_PRIME)
  }

  publicKeyBytes(): Bytes {
    return bigIntToBytesMinimal(this.publicKey)
  }

  exchange(remoteKeyBytes: Bytes): Bytes {
    const remoteKey: bigint = bytesToBigInt(remoteKeyBytes)
    this.sharedSecret = modPow(remoteKey, this.privateKey, DH_PRIME)
    return this.sharedSecretBytes()
  }

  sharedSecretBytes(): Bytes {
    return bigIntToBytesMinimal(this.sharedSecret)
  }
}

export function verifyServerSignature(data: Bytes, signature: Bytes): boolean {
  const modulus: bigint = BigInt("0x" + SERVER_SIGNATURE_MODULUS_HEX)
  if (signature.length !== 256) return false
  const value: bigint = bytesToBigInt(signature)
  if (value >= modulus) return false
  const decoded: bigint = modPow(value, RSA_EXPONENT, modulus)
  const em: Bytes = bigIntToBytesFixed(decoded, 256)
  const hash: Bytes = sha1(data)
  const digestInfo: Bytes = new Uint8Array(SHA1_DIGEST_INFO.length + hash.length)
  digestInfo.set(SHA1_DIGEST_INFO, 0)
  digestInfo.set(hash, SHA1_DIGEST_INFO.length)
  if (em[0] !== 0 || em[1] !== 1) return false
  const start: number = 2
  const end: number = em.length - digestInfo.length - 1
  if (end < start + 8) return false
  for (let index = start; index < end; index += 1) if (em[index] !== 0xff) return false
  if (em[end] !== 0) return false
  for (let index = 0; index < digestInfo.length; index += 1) {
    if (em[end + 1 + index] !== digestInfo[index]) return false
  }
  return true
}
