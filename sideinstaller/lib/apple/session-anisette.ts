import {
  AnisetteNotProvisionedError, AnisetteServer, AnisetteStore, adiLibraryOf, anisetteCandidates, rememberedClaim,
  type AnisetteIdentity, type AnisetteIdentityRef, type AnisetteServerEntry,
} from "./anisette"
import { isLocalAnisette, startLocalAnisette } from "./local-anisette"
import { readMachineProfile, type MachineProfile } from "./machine-profile"

export type SessionAnisetteProblem = "identityLost" | "unreachable"

export class SessionAnisetteError extends Error {
  constructor(readonly problem: SessionAnisetteProblem, readonly detail = "") {
    super(`the session's anisette identity is unavailable (${problem})${detail === "" ? "" : `: ${detail}`}`)
  }
}

export interface SessionAnisetteHost<Server> {
  startLocal(): Promise<string>
  servers(): Promise<AnisetteServerEntry[]>
  connect(url: string, machine: MachineProfile): Promise<Server>
  loadIdentity(key: string): AnisetteIdentity | null
}

type PinnableServer = Pick<AnisetteServer, "identity" | "slotKey" | "headers">

export function sessionAnisetteHost(servers: () => Promise<AnisetteServerEntry[]>): SessionAnisetteHost<AnisetteServer> {
  return {
    startLocal: startLocalAnisette,
    servers,
    connect: (url, machine) => AnisetteServer.connect(url, undefined, rememberedClaim(url) ?? "advertised", machine),
    loadIdentity: key => AnisetteStore.loadIdentity(key),
  }
}

function textOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function addressesFor<Server>(ref: AnisetteIdentityRef, host: SessionAnisetteHost<Server>): Promise<string[]> {
  if (isLocalAnisette(ref.server)) {
    try {
      return [await host.startLocal()]
    } catch (error) {
      throw new SessionAnisetteError("unreachable", textOf(error))
    }
  }
  const servers = await host.servers()
  const library = adiLibraryOf(ref.server, servers)
  return anisetteCandidates(ref.server, servers).filter(url => adiLibraryOf(url, servers) === library)
}

export async function openSessionAnisette<Server extends PinnableServer>(
  ref: AnisetteIdentityRef, host: SessionAnisetteHost<Server>,
): Promise<Server> {
  const identity = ref.identityKey === "" ? null : host.loadIdentity(ref.identityKey)
  if (identity === null) throw new SessionAnisetteError("identityLost")

  const machine = readMachineProfile(ref.machine)
  let unreachable: string | null = null
  for (const url of await addressesFor(ref, host)) {
    try {
      const server = await host.connect(url, machine)
      server.identity = identity
      await server.headers()
      server.slotKey = ref.identityKey
      return server
    } catch (error) {
      if (!(error instanceof AnisetteNotProvisionedError)) unreachable ??= textOf(error)
    }
  }
  throw unreachable === null
    ? new SessionAnisetteError("identityLost")
    : new SessionAnisetteError("unreachable", unreachable)
}
