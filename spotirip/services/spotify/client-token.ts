import { fetch } from "scripting"
import { CLIENT_ID_HEX, CLIENT_TOKEN_CLIENT_VERSION } from "./constants"
import { decodeClientTokenResponse, encodeClientTokenRequest } from "./proto/clienttoken"

export async function requestClientToken(deviceId: string): Promise<string> {
  const body = encodeClientTokenRequest(deviceId, CLIENT_TOKEN_CLIENT_VERSION, CLIENT_ID_HEX)
  const response = await fetch("https://clienttoken.spotify.com/v1/clienttoken", {
    method: "POST",
    headers: { "Accept": "application/x-protobuf", "User-Agent": "go-librespot/dev" },
    body,
    timeout: 30,
  })
  if (response.status !== 200) throw new Error("clienttoken HTTP " + response.status)
  const bytes = new Uint8Array(await response.arrayBuffer())
  const decoded = decodeClientTokenResponse(bytes)
  if (decoded.responseType !== 1) {
    throw new Error("clienttoken: unexpected response type " + decoded.responseType + (decoded.hasChallenges ? " (challenges unsupported)" : ""))
  }
  if (decoded.token === "") throw new Error("clienttoken: missing token")
  return decoded.token
}
