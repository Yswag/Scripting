import { randomBytes, type Bytes } from "../../encoding"

export interface RandBytes {
  randbytes(count: number): Bytes
}

export const systemRandom: RandBytes = {
  randbytes(count: number): Bytes {
    return randomBytes(count)
  },
}
