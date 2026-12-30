import type { Bytes } from "../util"
import { SRP_GROUP_3072, SRPClient, concat, fromBase64, hashWith, toBase64, utf8 } from "../util"
import { decodeTLV, encodeTLV, TLV, tlvU8, tlvU8Value, tlvValue } from "./tlv"
import { PS_MSG05, PS_MSG06, chacha20Poly1305Decrypt, chacha20Poly1305Encrypt, messageNonce } from "./aead"
import { hkdfSha512, pairSetupEncryptKey } from "./hkdf"
import { decodeOPack, encodeOPack, type OPackDictionary } from "./opack"
import { PeerFrames, PAIR_SETUP_USERNAME, PAIR_SETUP_HASH, type RPPeer } from "./pairsetup"
import { generateX25519, verifyHandshakeRequest, verifyMessage } from "./pairverify"
import type { HostIdentity } from "./pairstore"

const M5_HOST_ALT_IRK: Bytes = new Uint8Array([
  0xe9, 0xe8, 0x2d, 0xc0, 0x6a, 0x49, 0x79, 0x6b, 0x56, 0x6f, 0x74, 0x00, 0x19, 0xb1, 0xc7, 0x7b,
])

export interface ManualHandshakePeer {
  name: string | null
  model: string | null
  udid: string | null
  identifier: string | null
  kvsData: string | null
}

export interface ManualHandshake {
  wireProtocolVersion: number
  minimumSupportedWireProtocolVersion: number
  deviceOptions: Record<string, unknown>
  peer: ManualHandshakePeer | null
}

export interface PairSetupChallenge {
  salt: Bytes
  serverPublicKey: Bytes
}

export interface DeviceIdentity {
  accountId: string
  altIrk: Bytes
  model: string
  name: string
  udid: string
}

export interface PairSetupClientOptions {
  identity: HostIdentity
  signingKey: CryptoKey
  hostname: string
}

function dig(value: any, ...path: string[]): any {
  let current = value
  for (const key of path) {
    if (current === null || current === undefined) return undefined
    current = current[key]
  }
  return current
}

function payloadOf(value: any): any {
  return value?.message?.plain?._0 ?? value
}

function pairingData(payload: any): { data: string; kind: string } | null {
  const node = dig(payload, "event", "_0", "pairingData", "_0")
  if (node === undefined || node === null || typeof node.data !== "string") return null
  return { data: node.data, kind: String(node.kind ?? "") }
}

function describeRejected(rejected: any): string {
  const description = dig(rejected, "wrappedError", "userInfo", "NSLocalizedDescription")
  return typeof description === "string" ? description : JSON.stringify(rejected).slice(0, 200)
}

function pairingEvent(tlv: Bytes, kind: string, sendingHost: string, startNewSession: boolean): unknown {
  const inner: Record<string, unknown> = { data: toBase64(tlv), kind, startNewSession }
  if (sendingHost.length > 0) inner.sendingHost = sendingHost
  return { event: { _0: { pairingData: { _0: inner } } } }
}

function pairVerifyFailedEvent(): unknown {
  return { event: { _0: { pairVerifyFailed: {} } } }
}

async function handshakeOver(frames: PeerFrames): Promise<ManualHandshake> {
  await frames.send(verifyHandshakeRequest())
  const payload = payloadOf(await frames.receive())
  const handshake = dig(payload, "response", "_1", "handshake", "_0")
  if (handshake === undefined || handshake === null) {
    throw new Error(`handshake: unexpected response ${JSON.stringify(payload).slice(0, 200)}`)
  }
  const peer = handshake.peerDeviceInfo ?? null
  return {
    wireProtocolVersion: Number(handshake.wireProtocolVersion ?? 0),
    minimumSupportedWireProtocolVersion: Number(handshake.minimumSupportedWireProtocolVersion ?? 0),
    deviceOptions: handshake.deviceOptions ?? {},
    peer: peer === null ? null : {
      name: typeof peer.name === "string" ? peer.name : null,
      model: typeof peer.model === "string" ? peer.model : null,
      udid: typeof peer.udid === "string" ? peer.udid : null,
      identifier: typeof peer.identifier === "string" ? peer.identifier : null,
      kvsData: typeof peer.deviceKVSData === "string" ? peer.deviceKVSData : null,
    },
  }
}

export async function probeHandshake(peer: RPPeer): Promise<ManualHandshake> {
  return handshakeOver(new PeerFrames(peer, "handshake"))
}

export class PairSetupClient {
  private readonly frames: PeerFrames
  private challenge: PairSetupChallenge | null = null
  private srp: SRPClient | null = null

  constructor(private readonly options: PairSetupClientOptions, peer: RPPeer) {
    this.frames = new PeerFrames(peer, "pair-setup")
  }

  async handshake(): Promise<ManualHandshake> {
    return handshakeOver(this.frames)
  }

  async start(): Promise<PairSetupChallenge> {
    await this.abandonPairVerify()

    const m1 = encodeTLV([tlvU8(TLV.Method, 0), tlvU8(TLV.State, 1)])
    await this.frames.send(pairingEvent(m1, "setupManualPairing", this.options.hostname, true))

    for (;;) {
      const payload = await this.nextPayload()
      const rejected = dig(payload, "event", "_0", "pairingRejectedWithError")
      if (rejected !== undefined) throw new Error(`pair-setup rejected: ${describeRejected(rejected)}`)
      if (dig(payload, "event", "_0", "awaitingUserConsent") !== undefined) continue

      const data = pairingData(payload)
      if (data === null) throw new Error(`pair-setup: unexpected frame ${JSON.stringify(payload).slice(0, 300)}`)

      const tlv = decodeTLV(fromBase64(data.data))
      const error = tlvU8Value(tlv, TLV.ErrorResponse)
      if (error !== null) throw new Error(`pair-setup: the device refused the request (kTLVError ${error})`)

      const salt = tlvValue(tlv, TLV.Salt)
      const publicKey = tlvValue(tlv, TLV.PublicKey)
      if (tlvU8Value(tlv, TLV.State) === 2 && salt !== null && publicKey !== null) {
        this.challenge = { salt, serverPublicKey: publicKey }
        return this.challenge
      }
    }
  }

  async submitPin(pin: string): Promise<void> {
    if (this.challenge === null) throw new Error("pair-setup: start() must run before submitPin()")
    const srp = new SRPClient({
      group: SRP_GROUP_3072,
      hash: hashWith(PAIR_SETUP_HASH),
      username: PAIR_SETUP_USERNAME,
      usernameForX: PAIR_SETUP_USERNAME,
      proofStyle: "crate",
    })
    const pinBytes = utf8(pin.slice(0, 6))
    const proof = srp.process(this.challenge.salt, this.challenge.serverPublicKey, pinBytes)
    pinBytes.fill(0)

    const m3 = encodeTLV([
      tlvU8(TLV.State, 3),
      { type: TLV.PublicKey, data: srp.aPub },
      { type: TLV.Proof, data: proof },
    ])
    await this.frames.send(pairingEvent(m3, "setupManualPairing", this.options.hostname, false))

    for (;;) {
      const payload = await this.nextPayload()
      const rejected = dig(payload, "event", "_0", "pairingRejectedWithError")
      if (rejected !== undefined) throw new Error(`pair-setup rejected: ${describeRejected(rejected)}`)

      const data = pairingData(payload)
      if (data === null) throw new Error(`pair-setup M4: unexpected frame ${JSON.stringify(payload).slice(0, 300)}`)

      const tlv = decodeTLV(fromBase64(data.data))
      const error = tlvU8Value(tlv, TLV.ErrorResponse)
      if (error !== null) throw new Error(`pair-setup: the PIN was rejected (kTLVError ${error})`)

      const serverProof = tlvValue(tlv, TLV.Proof)
      if (serverProof === null) throw new Error("pair-setup M4: missing the device's proof")
      if (!srp.verifyM2(serverProof)) throw new Error("pair-setup M4: the device's proof did not match")
      this.srp = srp
      return
    }
  }

  async complete(): Promise<DeviceIdentity> {
    if (this.srp === null || this.srp.sessionKey === null) {
      throw new Error("pair-setup: submitPin() must run before complete()")
    }
    const sessionKey = this.srp.sessionKey
    const encryptKey = await pairSetupEncryptKey(sessionKey)
    const signMaterial = await hkdfSha512(
      sessionKey, utf8("Pair-Setup-Controller-Sign-Salt"), "Pair-Setup-Controller-Sign-Info", 32,
    )

    const subtle: any = (globalThis as any).crypto.subtle
    const signature = new Uint8Array(await subtle.sign(
      { name: "Ed25519" },
      this.options.signingKey,
      concat(signMaterial, utf8(this.options.identity.identifier), this.options.identity.publicKey),
    ))

    const hostInfo: OPackDictionary = {
      altIRK: M5_HOST_ALT_IRK,
      btAddr: "11:22:33:44:55:66",
      mac: new Uint8Array([0x11, 0x22, 0x33, 0x44, 0x55, 0x66]),
      remotepairing_serial_number: "AAAAAAAAAAAA",
      accountID: this.options.identity.identifier,
      model: "computer-model",
      name: this.options.hostname,
    }
    const inner = encodeTLV([
      { type: TLV.Identifier, data: utf8(this.options.identity.identifier) },
      { type: TLV.PublicKey, data: this.options.identity.publicKey },
      { type: TLV.Signature, data: signature },
      { type: TLV.Info, data: encodeOPack(hostInfo) },
    ])
    const m5 = await chacha20Poly1305Encrypt(encryptKey, messageNonce(PS_MSG05), inner)
    await this.frames.send(pairingEvent(encodeTLV([
      { type: TLV.EncryptedData, data: m5 },
      tlvU8(TLV.State, 5),
    ]), "setupManualPairing", this.options.hostname, false))

    for (;;) {
      const payload = await this.nextPayload()
      const data = pairingData(payload)
      if (data === null) throw new Error(`pair-setup M6: unexpected frame ${JSON.stringify(payload).slice(0, 300)}`)

      const tlv = decodeTLV(fromBase64(data.data))
      const error = tlvU8Value(tlv, TLV.ErrorResponse)
      if (error !== null) throw new Error(`pair-setup M6: the device refused (kTLVError ${error})`)

      const encrypted = tlvValue(tlv, TLV.EncryptedData)
      if (encrypted === null) continue

      const plain = await chacha20Poly1305Decrypt(encryptKey, messageNonce(PS_MSG06), encrypted)
      const innerTlv = decodeTLV(plain)
      const infoBytes = tlvValue(innerTlv, TLV.Info)
      if (infoBytes === null) throw new Error("pair-setup M6: missing Info")
      return parseDeviceIdentity(decodeOPack(infoBytes))
    }
  }

  private async abandonPairVerify(): Promise<void> {
    const ephemeral = await generateX25519()
    await this.frames.send(verifyMessage(encodeTLV([
      tlvU8(TLV.State, 1),
      { type: TLV.PublicKey, data: ephemeral.publicKey },
    ]), true))
    const payload = await this.nextPayload()
    const rejected = dig(payload, "event", "_0", "pairingRejectedWithError")
    if (rejected !== undefined) throw new Error(`pair-verify rejected: ${describeRejected(rejected)}`)
    await this.frames.send(pairVerifyFailedEvent())
  }

  private async nextPayload(): Promise<any> {
    return payloadOf(await this.frames.receive())
  }
}

function parseDeviceIdentity(value: unknown): DeviceIdentity {
  if (value === null || typeof value !== "object" || Array.isArray(value) || value instanceof Uint8Array) {
    throw new Error("pair-setup M6: Info is not a dictionary")
  }
  const dict = value as OPackDictionary
  const accountId = dict.accountID
  const altIrk = dict.altIRK
  const model = dict.model
  const name = dict.name
  const udid = dict.remotepairing_udid
  if (typeof accountId !== "string") throw new Error("pair-setup M6: the device Info has no accountID")
  if (!(altIrk instanceof Uint8Array) || altIrk.length !== 16) {
    throw new Error("pair-setup M6: the device altIRK must be 16 bytes")
  }
  if (typeof model !== "string") throw new Error("pair-setup M6: the device Info has no model")
  if (typeof name !== "string") throw new Error("pair-setup M6: the device Info has no name")
  if (typeof udid !== "string") throw new Error("pair-setup M6: the device Info has no remotepairing_udid")
  return { accountId, altIrk, model, name, udid }
}
