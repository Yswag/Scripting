import { encodeUtf8, randomBytes, type Bytes } from "../../encoding"
import { buildSpc } from "./container"
import { buildExtDeviceAuthBody, sampleDefaultLayout } from "./fields"
import { generateMovieId } from "./movieid"
import { systemRandom, type RandBytes } from "./rng"
import { buildSessionKeyR1, verifySessionKeyR1 } from "./session-key"
import { TAG_ANTI_REPLAY_SEED, buildTllvStream, parseTllvStream } from "./tllv"

export interface SpcRequest {
  certDer: Bytes
  keyUri: string
  adamId: number | bigint
  movieId?: bigint
  now?: number
  sk?: Bytes
  hu?: Bytes
  r1?: Bytes
  r1Iv?: Bytes
  integrity?: Bytes
  spck?: Bytes
  dataIv?: Bytes
  extDeviceAuthBody?: Bytes
  extNonce16?: Bytes
  extTail32?: Bytes
  rng?: RandBytes
}

export interface SpcResult {
  data: Bytes
  tllv: Bytes
  antiReplaySeed: Bytes
}

export function generateSpc(request: SpcRequest): SpcResult {
  if (request.keyUri === "") throw new Error("fairplay: keyUri must not be empty")
  if (request.certDer.length === 0) throw new Error("fairplay: certDer must not be empty")
  const rng = request.rng ?? systemRandom
  const certDer = request.certDer
  const r2 = rng.randbytes(21)
  const sessionKey = buildSessionKeyR1(r2, {
    sk: request.sk,
    hu: request.hu,
    r1: request.r1,
    iv: request.r1Iv,
    integrity: request.integrity,
    rng,
  })
  if (!verifySessionKeyR1(r2, sessionKey.sessionKeyR1, sessionKey.integrity)) {
    throw new Error("fairplay: SessionKeyR1 failed its integrity self-check")
  }
  const spck = request.spck ?? randomBytes(16)
  const dataIv = request.dataIv ?? randomBytes(16)
  const movieId = request.movieId ?? generateMovieId()
  const now = request.now ?? Math.floor(Date.now() / 1000)
  const ext80 = request.extDeviceAuthBody ?? buildExtDeviceAuthBody(certDer, {
    nonce16: request.extNonce16,
    tail32: request.extTail32,
    rng,
  })
  const layout = sampleDefaultLayout(encodeUtf8(request.keyUri).length, rng)
  const tllv = buildTllvStream(request.keyUri, request.adamId, movieId, now, rng, {
    layout,
    extDeviceAuthBody: ext80,
    sessionKeyR1Integrity: sessionKey.integrity,
    sessionKeyR1: sessionKey.sessionKeyR1,
    r2,
  })
  const data = buildSpc(tllv, certDer, spck, dataIv)
  const seeds = parseTllvStream(tllv).filter(block => block.tag === TAG_ANTI_REPLAY_SEED)
  if (seeds.length !== 1 || seeds[0].value.length !== 16) throw new Error("fairplay: AntiReplaySeed missing")
  return { data, tllv, antiReplaySeed: seeds[0].value }
}
