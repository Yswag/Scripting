import { aes128CbcEncrypt, aes128EcbEncrypt, hmacSha1, sha1, sha256 } from "../crypto"
import { be32, be64, encodeUtf8, randomBytes, toHex, writeBe32, writeBe64, type Bytes } from "../encoding"

export const TRACK_SYNC = 302
export const LEASE_SYNC = 308

const HEADER = new Uint8Array([4, 2, 0, 1])
const MAC_MASK = new Uint8Array([
  0x29, 0x8b, 0x81, 0xfb, 0xf2, 0x21, 0x8c, 0xfd, 0xf4, 0xda, 0xfd, 0x4f, 0x09, 0x99, 0x0e, 0xa5,
  0xc6, 0x7a, 0x26, 0xc1,
])
const WRAPPING_KEY = new Uint8Array([
  0x7a, 0x95, 0x7c, 0x7b, 0xca, 0x06, 0xe4, 0x62, 0x2d, 0x6c, 0xea, 0xaa, 0xc9, 0x39, 0xc6, 0x90,
])
const IV = new Uint8Array([
  0x26, 0xec, 0x5a, 0xf1, 0x2f, 0x71, 0xab, 0x6a, 0xd2, 0x94, 0x3e, 0xae, 0x68, 0x4d, 0xd8, 0xc3,
])
const PLAYBACK_GUID_PREFIX = "gamdl:store-playback:v1\0"

export function storePlaybackProof(dsid: bigint, machine: Bytes, profile: Bytes, kind: number, now: number, entropy: Bytes): Bytes {
  if (machine.length !== 18) throw new Error("store playback: machine ID must be 18 bytes")
  if (profile.length !== 60) throw new Error("store playback: profile data must be 60 bytes")
  if (dsid <= 0n || dsid > 0xffffffffffffffffn) throw new Error("store playback: invalid account ID")
  if (kind !== TRACK_SYNC && kind !== LEASE_SYNC) throw new Error("store playback: invalid sync type")
  if (entropy.length !== 684) throw new Error("store playback: entropy must be 684 bytes")
  const packet = new Uint8Array(708)
  packet.set(HEADER, 0)
  packet.set(entropy.subarray(0, 12), 4)
  const plain = entropy.slice(12)
  let offset = 0
  const field = (tag: bigint, size: number, value?: Bytes): void => {
    const padded = (Math.floor(size / 16) + 1) * 16
    writeBe64(plain, offset, tag)
    writeBe32(plain, offset + 8, padded)
    writeBe32(plain, offset + 12, size)
    if (value !== undefined) plain.set(value.subarray(0, size), offset + 16)
    offset += 16 + padded
  }
  field(0x0fce6514f2ff4860n, 4, be32(kind))
  field(0x8e338ed8f25c1ca1n, 8, be64(dsid))
  field(0x5fcac2ce0b03ac4an, 4, be32(0x42))
  field(0x31aec49c4e24b122n, 4, new Uint8Array(4))
  field(0x991cf04adddb793en, 4, new Uint8Array([1, 0x49, 0, 0]))
  field(0x191244a82046603dn, 8, be64(BigInt(now)))
  field(0x7cec558d741cf3f5n, 60, profile)
  field(0x2c23cac3ac541d05n, 4)
  field(0x9c89d589224c9b38n, 48)
  const created = new Uint8Array(16)
  writeBe64(created, 8, BigInt(now))
  field(0x5581caa1d0a845b3n, 16, created)
  field(0x8ae076c3bcdfd5d8n, 103)
  field(0x38ed5984ca76529dn, 8, be64(BigInt(now + 30 * 86400)))
  field(0xc48273000e5f4895n, 16, new Uint8Array([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))
  field(0xbdc367843cf56853n, 12, new Uint8Array([0, 0, 0, 1, 0, 0, 0, 0, 5, 0, 0, 2]))
  if (offset !== 672) throw new Error("store playback: field layout drift")

  const digest = sha1(HEADER, machine, be64(dsid), packet.subarray(4, 16))
  const key = aes128EcbEncrypt(WRAPPING_KEY, digest.subarray(0, 16))
  const ciphertext = aes128CbcEncrypt(key, IV, plain)
  if (ciphertext.length !== 672) throw new Error("store playback: unexpected ciphertext length")
  packet.set(ciphertext, 16)
  const macKey = new Uint8Array(20)
  for (let index = 0; index < 20; index += 1) macKey[index] = MAC_MASK[index] ^ digest[index]
  const mac = hmacSha1(macKey, packet.subarray(0, 688))
  packet.set(mac, 688)
  return packet
}

export function hardwareBinding(identifier: string, guid: string): Bytes {
  return sha256(encodeUtf8("amrip:store-hardware:v1\0"), encodeUtf8(`${identifier}\0${guid}`)).slice(0, 20)
}

export interface StorePlaybackIdentity {
  guid: string
  machine: Bytes
  dsid: bigint
  profile: Bytes
}

export function playbackIdentity(hardware: Bytes, dsid: string, profile: Bytes): StorePlaybackIdentity {
  if (hardware.length !== 20) throw new Error("store playback: hardware binding must be 20 bytes")
  if (!/^[0-9]{1,20}$/.test(dsid)) throw new Error("store playback: invalid account ID")
  if (profile.length !== 60) throw new Error("store playback: profile data must be 60 bytes")
  const machine = sha256(encodeUtf8(PLAYBACK_GUID_PREFIX), hardware).slice(0, 18)
  const zero = "0".repeat(14)
  const guid = [toHex(machine), zero, zero, zero, zero, zero].join(".")
  return { guid, machine, dsid: BigInt(dsid), profile }
}

export function playbackProof(identity: StorePlaybackIdentity, kind: number, now: number = Math.floor(Date.now() / 1000), entropy: Bytes = randomBytes(684)): Bytes {
  return storePlaybackProof(identity.dsid, identity.machine, identity.profile, kind, now, entropy)
}
