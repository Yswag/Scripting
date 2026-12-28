import { openCipherFromKey } from "./cipher"
import { deriveKey, disposeDeriveWorker } from "./derive"

const REFERENCE_RESPONSE: string = "0a1014f2da22259bec7c2bd1aa4e3d70c5011204b8c1648f"
const REFERENCE_KEY: string = "5bb81c9c5bf46703b0be1018cc567efe10ee6a204f30d36601000000"
const REFERENCE_VECTOR: string = "8b2c7c89bfd78d6b11c4173782b86cf5cf03130b1ab156d0931068749c38aae5d4c8c16c336c09637b5d44d11bae8e4dceb33368e1f4d6c0ac072753c4b5f9e4"
const EXPECTED_OFFSET_0: string = "4bffef38ce2cb20ea8209b6772a768e51d70bc9bc30c706352488b81ee31d15d799d0664caecebbeae65bde49554391b5cf7afc8f1b8348f857a7b91e11dd82e"

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2)
  for (let index = 0; index < out.length; index += 1) out[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  return out
}

function bytesToHex(bytes: Uint8Array): string {
  let text = ""
  for (let index = 0; index < bytes.length; index += 1) text += bytes[index].toString(16).padStart(2, "0")
  return text
}

function patterned(size: number): Uint8Array {
  const data = new Uint8Array(size)
  for (let index = 0; index < size; index += 1) data[index] = (index * 3) & 0xff
  return data
}

export async function selfTestPlayplay(): Promise<void> {
  try {
    const key = await deriveKey(hexToBytes(REFERENCE_RESPONSE))
    if (bytesToHex(key) !== REFERENCE_KEY.toLowerCase()) throw new Error("derive self-test failed")
    const cipher = openCipherFromKey(key)
    const first = patterned(64)
    cipher.decrypt(0, first)
    if (bytesToHex(first) !== EXPECTED_OFFSET_0) throw new Error("cipher self-test failed")
    const second = patterned(64)
    cipher.decrypt(256, second)
    if (bytesToHex(second) !== REFERENCE_VECTOR) throw new Error("cipher vector self-test failed")
  } finally {
    disposeDeriveWorker()
  }
}
