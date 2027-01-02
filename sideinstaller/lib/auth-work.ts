import type { EngineContext, Translate } from "./engine-contracts"
import type { AccountKey, AppGroupFinder } from "./refresh"
import type { ListedCertificate } from "./apps"
import { ask, confirm } from "./engine-prompts"
import { StepError, textOf } from "./step-error"
import { RunCache } from "./run-cache"
import { certificateLabel } from "./certificate-label"
import { signingKeyFor } from "./signing-key"
import { AnisetteNotProvisionedError, AppleHttpError, GrandSlamError, PortalError, isStaleAnisette } from "./apple-errors"
import { isLocalAnisette } from "./anisette-lifecycle"
import {
  activeAccount, expireSession, isSessionUsable, loadSession, rememberAccount, saveAppIdQuota, saveSession,
  saveTeam, verdictFor,
} from "./account-state"
import {
  AccountLockedError, AnisetteServer, AppleRefusals, CodeAttemptsExhaustedError, GSA_CLIENT_INFO, GSA_USER_AGENT,
  GrandSlam, NoCodeError, PortalClient, SessionAnisetteError, SignInExpiredError, SmsNotSentError,
  anisetteCandidates, claimFits, ensureSigningIdentity, fetchAnisetteServers, fetchUrlBag, isCredentialRejection,
  openSessionAnisette, outcomeOf, recordSignIn, rememberedClaim, saveAnisettePick, saveClaim,
  savedAnisettePick, selectIdentity, selectedMachine, sessionAnisetteHost, signInForDeveloperToken, startLocalAnisette,
  type AnisetteClaim, type AnisetteServerEntry, type AppId, type AppToken, type CodePrompt, type DeveloperCertificate,
  type MachineProfile, type ProvisioningUrls, type Team,
} from "./apple"

/**
 * A choice between named options. Index, or `null` when the sheet was dismissed.
 *
 * Reached through `globalThis` for the same reason `ask` is: at runtime `Dialog` is a global, and
 * a test can put a person in its place to see what the sheet was asked to offer.
 */
async function choose(
  title: string, message: string, actions: { label: string, destructive?: boolean }[],
): Promise<number | null> {
  const result = await (globalThis as any).Dialog.actionSheet({ title, message, actions })
  return typeof result === "number" ? result : null
}

// MARK: - anisette

/** The community list, fetched once per run: the live one, or the snapshot when it can't be. */
let anisetteServerList: AnisetteServerEntry[] | null = null

async function loadAnisetteServers(ctx: { say: EngineContext["say"] }): Promise<AnisetteServerEntry[]> {
  if (anisetteServerList !== null) return anisetteServerList
  const { servers, live } = await fetchAnisetteServers()
  anisetteServerList = servers
  ctx.say(live ? "signin.anisetteList" : "signin.anisetteListFallback", { count: servers.length }, live ? undefined : "warn")
  return servers
}

/**
 * The machine on this device, started on first use. It goes first in the candidate order: it is
 * the only one that cannot be somebody else's to take down. A failure here is not fatal — the
 * list behind it is.
 */
async function localAnisetteCandidate(ctx: { say: EngineContext["say"] }): Promise<string[]> {
  try {
    return [await startLocalAnisette()]
  } catch (error) {
    ctx.say("signin.anisetteLocalFailed", { message: error instanceof Error ? error.message : String(error) }, "warn")
    return []
  }
}

/** Connect to one anisette server, and bring up an identity it accepts for `claim`. */
async function connectAnisette(
  ctx: { say: EngineContext["say"] },
  bag: Record<string, string>,
  provisioning: ProvisioningUrls,
  url: string,
  machine: MachineProfile,
  claim: AnisetteClaim = "advertised",
): Promise<AnisetteServer> {
  ctx.say("signin.connectingAnisette", { server: url })
  const server = await AnisetteServer.connect(url, undefined, claim, machine)
  await selectIdentity(server, provisioning, new GrandSlam(bag, server).postPlist)
  return server
}

// MARK: - what a failed attempt means

/**
 * Apple's rate limit (HTTP 429). Switching anisette servers doesn't avoid it, and every attempt
 * can extend the wait, so the sign-in stops.
 */
function isAppleRateLimit(error: unknown): boolean {
  if (error instanceof AppleHttpError && error.status === 429) return true
  const message = textOf(error).toLowerCase()
  return message.includes("apple.com") && message.includes("429 too many requests")
}

/** GrandSlam -20209: Apple locked the account until it is reset at iForgot. */
function isAccountLocked(error: unknown): boolean {
  if (error instanceof AccountLockedError) return true
  if (error instanceof GrandSlamError && error.code === -20209) return true
  const message = textOf(error).toLowerCase()
  return message.includes("-20209") || message.includes("locked for security reasons") || message.includes("iforgot")
}

/** Apple developer error 1102: the account's owner is too young for developer services. */
function isUnderageError(error: unknown): boolean {
  if (error instanceof PortalError && error.code === 1102) return true
  const message = textOf(error).toLowerCase()
  return message.includes("developer error 1102") || message.includes("error 1102")
}

/** Apple developer error 2160: the account's email address isn't verified yet. */
function isEmailUnverifiedError(error: unknown): boolean {
  if (error instanceof PortalError && error.code === 2160) return true
  const message = textOf(error).toLowerCase()
  return message.includes("developer error 2160") || message.includes("error 2160")
}

/** Attempts in a row that never reached Apple before the sign-in gives up on the servers. */
const APPLE_UNREACHABLE_LIMIT = 2

/**
 * An attempt that never reached Apple: no HTTP status and no GrandSlam code came back, so the
 * request could not be sent at all. Every anisette server starts with the same request to Apple's
 * sign-in server, so more of them would fail the same way.
 */
function isAppleUnreachable(error: unknown): boolean {
  if (error instanceof AppleHttpError || error instanceof GrandSlamError || error instanceof StepError) return false
  if (error instanceof AnisetteNotProvisionedError) return false
  return true
}

// MARK: - the saved session, and the portal it opens

/**
 * The portal client for a saved session, or null when the account has none that is still usable.
 *
 * Sign-in uses this to skip the password; a probe uses it to reach the portal without one. Both
 * matter: the token belongs to the anisette identity it was issued for, so the same server has to
 * be brought back up before the token means anything. Throws the same way sign-in would — a stale
 * session and an unreachable anisette server are both the caller's to decide about.
 */
export async function openSavedSession(
  email: string,
  say: EngineContext["say"],
): Promise<PortalClient | null> {
  const saved = loadSession(email)
  if (saved === null || !isSessionUsable(saved)) return null
  let anisette: AnisetteServer
  try {
    anisette = await openSessionAnisette(saved.anisette, sessionAnisetteHost(() => loadAnisetteServers({ say })))
  } catch (error) {
    if (!(error instanceof SessionAnisetteError)) throw error
    recordSignIn("identity", error.problem === "identityLost" ? "lost" : "unreachable", saved.anisette.server)
    throw error.problem === "identityLost"
      ? new StepError("identity.noSession", { email })
      : new StepError("signin.identityUnreachable", { message: error.detail })
  }
  return new PortalClient(anisette, saved.token, saved.adsid, undefined, () => {
    if (expireSession(email, saved.token)) recordSignIn("portal", "expired, same identity", anisette.url)
  })
}

function cacheOf(ctx: EngineContext): RunCache {
  ctx.cache ??= new RunCache()
  return ctx.cache
}

function urlBag(ctx: EngineContext): Promise<Record<string, string>> {
  return cacheOf(ctx).once("bag", () => fetchUrlBag(GSA_CLIENT_INFO, GSA_USER_AGENT))
}

function portalKey(email: string): string {
  return `portal:${email.toLowerCase()}:${loadSession(email)?.token ?? ""}`
}

export function savedPortal(ctx: EngineContext, email: string): Promise<PortalClient | null> {
  return cacheOf(ctx).once(portalKey(email), () => openSavedSession(email, ctx.say))
}

function teamsOf(ctx: EngineContext, client: PortalClient): Promise<Team[]> {
  return cacheOf(ctx).once(`teams:${client.token}`, () => client.listTeams())
}

function adoptPortal(ctx: EngineContext, email: string, client: PortalClient, teams: Team[]): void {
  cacheOf(ctx).put(portalKey(email), client)
  cacheOf(ctx).put(`teams:${client.token}`, teams)
}

type SigningKey = Awaited<ReturnType<typeof signingKeyFor>>["key"]
type SigningIdentity = Awaited<ReturnType<typeof ensureSigningIdentity>>

export function signingIdentityFor(
  ctx: EngineContext, client: PortalClient, teamId: string, key: SigningKey,
): Promise<SigningIdentity> {
  return cacheOf(ctx).once(`identity:${client.token}:${teamId}`, () => ensureSigningIdentity(client, teamId, key, {
    onCertificateLimit: certificates => askWhichCertificateToRevoke(ctx.t, certificates),
    onCertificatesWithoutKey: certificates => confirmAnotherCertificate(ctx.t, certificates),
  }))
}

// MARK: - the identity's questions

/**
 * Which team signs the app.
 *
 * A free Apple ID is on one team, so the question is usually not worth asking; an account that
 * belongs to a real team has several, and which of them signs is the account holder's to say.
 */
export async function chooseTeam(t: Translate, teams: Team[]): Promise<Team> {
  if (teams.length === 0) throw new StepError("identity.noTeams")
  if (teams.length === 1) return teams[0]

  const index = await choose(
    t("identity.team.title"), t("identity.team.message"),
    teams.map(team => ({ label: `${team.name} — ${team.teamId}` })),
  )
  const team = index === null ? undefined : teams[index]
  if (team === undefined) throw new StepError("identity.teamCancelled")
  return team
}

/**
 * Which certificate to give up when Apple says the account is full (7460).
 *
 * Revoking one stops every app already signed with it from launching — including apps this project
 * never signed — so it is chosen from a list, then confirmed, and anything short of a clear yes
 * leaves the certificates alone. `null` means "revoke nothing", which ends the step instead of
 * spending another attempt.
 */
export async function askWhichCertificateToRevoke(
  t: Translate, certificates: DeveloperCertificate[],
): Promise<string | null> {
  const revocable = certificates.filter(certificate => certificate.serialNumber !== null)
  if (revocable.length === 0) return null

  const index = await choose(
    t("identity.revoke.title"), t("identity.revoke.message"),
    revocable.map(certificate => ({ label: certificateLabel(certificate), destructive: true })),
  )
  const chosen = index === null ? undefined : revocable[index]
  if (chosen === undefined || chosen.serialNumber === null) return null

  const sure = await confirm(
    t("identity.revoke.title"),
    t("identity.revoke.confirm", { name: certificateLabel(chosen) }),
    t("identity.revoke.button"),
  )
  return sure ? chosen.serialNumber : null
}

export async function confirmAnotherCertificate(t: Translate, certificates: DeveloperCertificate[]): Promise<void> {
  const sure: boolean = await confirm(
    t("identity.another.title"),
    t("identity.another.message", { names: certificates.map(certificateLabel).join("\n") }),
    t("identity.another.button"),
  )
  if (!sure) throw new StepError("identity.another.cancelled")
}

export interface RefreshAccount {
  client: PortalClient
  appIds: AppId[]
  certificates: ListedCertificate[]
  appGroup: AppGroupFinder
}

export async function openRefreshAccount(
  { account, teamId }: AccountKey, say: EngineContext["say"],
): Promise<RefreshAccount> {
  const client = await openSavedSession(account, say)
  if (client === null) throw new StepError("identity.noSession", { email: account })
  say("apps.session", { email: account })
  const { appGroupFinder } = await import("./refresh")
  const appGroup = appGroupFinder(client, teamId)
  const [{ appIds, maxQuantity }, certificates] = await Promise.all([
    client.listAppIds(teamId), client.listCertificates(teamId),
  ])
  saveAppIdQuota(account, { used: appIds.length, total: maxQuantity ?? 10, updatedAt: new Date().toISOString() })
  say("apps.listing", { count: appIds.length })
  say("apps.certificates", { count: certificates.length })
  return { client, appIds, certificates, appGroup }
}

export async function runSignIn(ctx: EngineContext): Promise<void> {
  // The account in use, or — on a first run — the one asked for here. A second Apple ID is
  // added in Settings, which is also where the account in use is chosen.
  await signInAs(ctx, activeAccount() ?? await askForAccount(ctx))
}

/** The Apple ID of a first run: asked for once, since everything else is keyed by the address. */
async function askForAccount(ctx: EngineContext): Promise<string> {
  const typed = await ask(ctx, "signin.email.title", "", false)
  const email = (typed ?? "").trim()
  if (email === "") throw new StepError("signin.cancelled")
  return email
}

/**
 * Signs in as `email`: its saved session when that is still good, Apple's password and second
 * factor when it is not. `email` is made the account in use at the end, so an address that never
 * signed in is not left as one.
 *
 * A gate runs this for the account in use; the account picker in Settings runs it for the account
 * being switched to, and a failure there leaves the store exactly as it was.
 */
export async function signInAs(ctx: EngineContext, email: string): Promise<void> {
  // The URL bag is needed either way: it also carries the anisette provisioning endpoints. It is
  // the sign-in's first request to Apple and doesn't go through a server, so when it can't be
  // sent at all, no anisette server would help (`isAppleUnreachable`).
  let bag: Record<string, string>
  try {
    bag = await urlBag(ctx)
  } catch (error) {
    if (!isAppleUnreachable(error)) throw error
    throw new StepError("signin.unreachable")
  }
  const start = bag["midStartProvisioning"]
  const finish = bag["midFinishProvisioning"]
  if (start === undefined || finish === undefined) throw new StepError("signin.noProvisioning")
  const provisioning: ProvisioningUrls = { midStartProvisioning: start, midFinishProvisioning: finish }

  /**
   * Uses the stored session for `email`, if there is one that is still good.
   *
   * Nothing is asked here on purpose: the token, the address it belongs to and the anisette
   * identity it was issued to are all already stored, so a sign-in that is still valid is not a
   * question. The token belongs to that identity, so `openSessionAnisette` has to bring the same one
   * back — if its slot is gone the call fails, the session is reported as stale, and the caller
   * falls through to a full sign-in rather than guessing.
   */
  const reuseSession = async (email: string): Promise<boolean> => {
    const saved = loadSession(email)
    if (saved === null || !isSessionUsable(saved)) return false
    ctx.say("signin.reusing", { email })
    try {
      const client = await savedPortal(ctx, email)
      if (client === null) return false
      const teams = await teamsOf(ctx, client)
      ctx.say("signin.verified", { teams: teams.length }, "ok")
      recordSignIn("session", "reused", saved.anisette.server)
      return true
    } catch (error) {
      const message = error instanceof StepError ? ctx.t(error.key, error.params) : textOf(error)
      ctx.say("signin.staleSession", { message }, "warn")
      recordSignIn("session", verdictFor(error) === "expired" ? "expired" : outcomeOf(error), saved.anisette.server)
      return false
    }
  }

  // 1. The saved session: the token, the address it belongs to and the anisette identity it was
  // issued to are all stored, so a sign-in that is still good is not a question.
  if (await reuseSession(email)) {
    rememberAccount(email)
    return
  }

  // 2. Full sign-in. The password lives in this one binding and is cleared before we return
  // — including when something throws.
  let password = await ask(ctx, "signin.password.title", "", true)
  if (password === null) throw new StepError("signin.cancelled")

  try {
    const servers = await loadAnisetteServers(ctx)
    const machine = selectedMachine()
    const candidates = [...new Set([
      ...(await localAnisetteCandidate(ctx)),
      ...anisetteCandidates(loadSession(email)?.anisette.server ?? savedAnisettePick(), servers)
        .filter(url => !isLocalAnisette(url)),
    ])]
    const refusals = new AppleRefusals(servers, machine.platform)
    const askCode = async (prompt: CodePrompt): Promise<string> => {
      if (prompt.ways !== undefined && prompt.ways.length > 0) {
        const entries: { answer: string, label: string }[] = []
        for (const way of prompt.ways) {
          if (!way.callsOnly) {
            entries.push({ answer: `text:${way.id}`, label: ctx.t("signin.code.textTo", { number: way.shown }) })
          }
          entries.push({ answer: `call:${way.id}`, label: ctx.t("signin.code.callTo", { number: way.shown }) })
        }
        const picked = await choose(ctx.t("signin.code.where"), prompt.reason, entries)
        if (picked === null) throw new StepError("signin.cancelled")
        return entries[picked].answer
      }
      if (prompt.attempt > 0) ctx.say("signin.codeRetry", { reason: prompt.reason }, "warn")
      const code = await ask(ctx, "signin.code.title", "", false, prompt.sentTo)
      if (code === null) throw new StepError("signin.cancelled")
      return code.trim()
    }

    // One anisette server at a time: Apple's HTTP 503 refusals go by the device sign-in reports
    // rather than by the server, so a server reporting the other one is still worth trying after
    // two of those (`AppleRefusals`). An attempt that never reached Apple is counted too: one is a
    // blip, two in a row mean something on this phone is blocking it.
    let anisette: AnisetteServer | null = null
    let token: AppToken | null = null
    let lastAnisetteError = ""
    let lastSignInError: unknown = null
    let unreachable = 0

    for (const [index, url] of candidates.entries()) {
      if (refusals.rulesOut(url)) continue

      // The claim that worked through this host last time goes first (BariStore saves the route),
      // and the server itself ignores it when it does not fit.
      let claim: AnisetteClaim = rememberedClaim(url) ?? "advertised"
      let switchedClaim = false
      let server: AnisetteServer
      try {
        server = await connectAnisette(ctx, bag, provisioning, url, machine, claim)
      } catch (error) {
        lastAnisetteError = textOf(error)
        ctx.say("signin.anisetteFailed", { server: url, message: lastAnisetteError }, "warn")
        recordSignIn("anisette", outcomeOf(error), url)
        continue
      }
      claim = server.claim

      ctx.say("signin.signingIn")
      // The identity in use is picked once more when the server refuses it as not provisioned with
      // it (-45061): that one is left out and the same server is asked again with another stored
      // identity, or with a new one — how a server that moved to another ADI library is followed.
      for (let pick = 1; ; pick++) {
        try {
          // The 2FA prompt takes no text: Apple's own prompt wording would have gone in the
          // dialog's small print, and the title is what the person is reading anyway.
          token = await signInForDeveloperToken(email, password, askCode, server, bag)
          anisette = server
          saveClaim(url, claim)
          break
        } catch (error) {
          // A cancelled prompt is not the server's fault.
          if (error instanceof StepError) throw error
          recordSignIn("attempt", outcomeOf(error), url)
          if (isStaleAnisette(error) && pick === 1) {
            ctx.say(error instanceof AnisetteNotProvisionedError ? "signin.anisetteRepick" : "signin.anisetteReset",
              { server: url, code: outcomeOf(error) }, "warn")
            recordSignIn("anisette reset", outcomeOf(error), url)
            try {
              await selectIdentity(server, provisioning, new GrandSlam(bag, server).postPlist, undefined, true)
            } catch (resetError) {
              lastAnisetteError = textOf(resetError)
              recordSignIn("anisette", outcomeOf(resetError), url)
              break
            }
            continue
          }
          // What Apple says about the account itself is the same through every server, so the
          // sign-in stops on it rather than spending the rest of the list.
          if (isAccountLocked(error)) throw new StepError("signin.locked")
          if (error instanceof SignInExpiredError) throw new StepError("signin.expired")
          if (error instanceof CodeAttemptsExhaustedError) throw new StepError("signin.codeAttempts")
          if (error instanceof NoCodeError) throw new StepError("signin.noCode")
          if (error instanceof SmsNotSentError) throw new StepError("signin.smsNotSent", { message: error.message })
          if (isUnderageError(error)) throw new StepError("signin.underage")
          if (isEmailUnverifiedError(error)) throw new StepError("signin.emailUnverified")
          if (error instanceof GrandSlamError && isCredentialRejection(error.code)) {
            throw new StepError("signin.rejected", { message: error.message })
          }
          lastSignInError = error
          ctx.say("signin.attemptFailed", { server: url, message: textOf(error) }, "warn")
          if (isAppleRateLimit(error)) throw new StepError("signin.rateLimited")
          if (error instanceof AppleHttpError && error.status === 503) {
            // A 503 is Apple's edge refusing the client claimed, not the server: the same server is
            // asked once more as the other claim, which is what BariStore's two claims are for.
            const other: AnisetteClaim = claim === "advertised" ? "current-mac" : "advertised"
            if (!switchedClaim && server.machine === null && claimFits(server.clientInfo, other)) {
              switchedClaim = true
              try {
                const swapped = await connectAnisette(ctx, bag, provisioning, url, machine, other)
                if (swapped.claim === other) {
                  ctx.say("signin.claimSwitch", { server: url })
                  server = swapped
                  claim = other
                  pick = 0
                  continue
                }
              } catch (switchError) {
                lastAnisetteError = textOf(switchError)
                recordSignIn("anisette", outcomeOf(switchError), url)
              }
            }
            refusals.record(url)
            if (refusals.endsSignIn(candidates.slice(index + 1))) {
              throw new StepError("signin.appleRefused", { message: error.message })
            }
          }
          unreachable = isAppleUnreachable(error) ? unreachable + 1 : 0
          if (unreachable >= APPLE_UNREACHABLE_LIMIT) throw new StepError("signin.unreachable")
          break
        }
      }
      if (token !== null) break
    }

    // Nothing got through: Apple's edge turning the client away is what stopped this unless a
    // server was the last word for another reason, and with no server answering at all there
    // was no identity to sign in with.
    if (anisette === null || token === null) {
      if (lastSignInError instanceof AppleHttpError && lastSignInError.status === 503) {
        throw new StepError("signin.appleRefused", { message: lastSignInError.message })
      }
      if (lastSignInError !== null) throw lastSignInError
      throw new StepError("signin.noAnisette", { message: lastAnisetteError })
    }

    const secondsLeft = Math.max(0, token.expiresAt - Math.floor(Date.now() / 1000))
    ctx.say("signin.gotToken", { seconds: secondsLeft }, "ok")
    // The server that worked is the one later sign-ins start with (`AnisetteServer.candidates`).
    saveAnisettePick(anisette.url)
    recordSignIn("sign-in", "ok", anisette.url)

    // Prove the token works before storing it: listTeams is the cheapest authenticated call and
    // it separates "token works" from "token expired" cleanly.
    const identity = {
      server: anisette.url,
      identityKey: anisette.slotKey,
      ...(anisette.machine === null ? {} : { machine: anisette.machine }),
    }
    const client = new PortalClient(anisette, token.token, token.adsid)
    const teams = await client.listTeams()
    if (teams.length === 0) ctx.say("signin.noTeams", undefined, "warn")
    else ctx.say("signin.verified", { teams: teams.length }, "ok")

    saveSession(email, token, identity)
    adoptPortal(ctx, email, client, teams)
    rememberAccount(email)
    ctx.say("signin.saved", undefined, "ok")
  } finally {
    password = ""
  }
}

export async function runIdentity(ctx: EngineContext): Promise<void> {
  // The account, not the password: this gate rides the session sign-in left behind, and it runs
  // before pairing because nothing here touches the device.
  const email = activeAccount() ?? ""
  if (email === "") throw new StepError("identity.noAccount")

  const client = await savedPortal(ctx, email)
  if (client === null) throw new StepError("identity.noSession", { email })

  const team = await chooseTeam(ctx.t, await teamsOf(ctx, client))
  ctx.say("identity.team", { name: team.name, teamId: team.teamId })

  // One key per Apple ID, made once. A key generated where one already existed orphans every
  // certificate the account holds, so which of the two happened is said out loud.
  const { key, created } = await signingKeyFor(email)
  ctx.say(created ? "identity.keyCreated" : "identity.keyReused", { email })

  const identity = await signingIdentityFor(ctx, client, team.teamId, key)
  ctx.say(
    identity.reused ? "identity.certificateReused" : "identity.certificateIssued",
    { name: certificateLabel(identity.certificate) },
    "ok",
  )

  // What the gates after this one need to know: the team every later call is filed under. The key
  // is already in `Storage` — and the certificate is deliberately not cached here, because it is
  // read back from the portal at the point of use rather than trusted from an earlier run.
  saveTeam(email, team.teamId)
}
