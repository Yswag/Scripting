// The apple package's public surface — the only thing outside `lib/apple` should import.
//
// One seam: sign an Apple ID in, and keep using what that produced. Reach an anisette server for
// the device-attestation identity Apple demands, sign in on GrandSlam for a developer token, spend
// that token at the developer portal — and remember it between runs, because a token belongs to the
// anisette identity it was issued for.
//
// Everything else in this directory is implementation, deliberately unexported here: the SRP legs,
// the plist and JSON body helpers, the anisette slot table, app-token parsing, the portal's request
// envelopes. Tests that need those reach in directly from `dev/`.
//
// A second seam hangs off the first: signing in produces a session, but signing an app needs an
// identity. `identity.ts` — the key that is never regenerated, and the certificate Apple issues for
// it — is what the gate between "signed in" and "paired" runs.

// --- why the calls can fail --------------------------------------------------------------------

export type { AdiMachine } from "./adi"
export { AppleHttpError, GrandSlamError, PortalError } from "./http"

// --- anisette: the device-attestation identity, and the headers built from it -------------------

export {
  AnisetteNotProvisionedError, AnisetteServer, AppleRefusals, anisetteCandidates, claimFits, fetchAnisetteServers,
  GSA_CLIENT_INFO, GSA_MAC_CLIENT_INFO, GSA_MAC_USER_AGENT, GSA_USER_AGENT, rememberedClaim, saveAnisettePick,
  saveClaim, savedAnisettePick, selectIdentity,
} from "./anisette"
export type { AnisetteClaim, AnisetteIdentity, AnisetteIdentityRef, AnisetteServerEntry, ProvisioningUrls } from "./anisette"

// --- the server that runs on this device ------------------------------------------------------------------------------------------------

export {
  isLocalAnisette, localAnisetteIsRunning, localAnisetteUrl, startLocalAnisette, stopLocalAnisette,
} from "./local-anisette"
export {
  clientInfoValid, loadMachineSettings, MACHINE_PRESETS, machineFieldValid, machineProfileOf, parseClientInfo,
  readCustomMachine, readMachineDetails, readMachineProfile, saveMachineSettings, selectedMachine, userAgentValid,
  withMachineDetails,
} from "./machine-profile"
export type {
  MachineChoice, MachineDetails, MachineField, MachinePlatform, MachineProfile, MachineSettings,
} from "./machine-profile"

// --- GrandSlam: the URL bag, then the two SRP legs up to a developer token ----------------------

export { GrandSlam, fetchUrlBag, isCredentialRejection, signInForDeveloperToken } from "./grandslam"
export {
  AccountLockedError, CodeAttemptsExhaustedError, CodeRefusedError, NoCodeError, SignInExpiredError,
  SmsNotSentError, WrongVerificationCodeError, classifyCodeFailure, readAccountWays, readPhoneAnswer,
  readSmsAnswer, readWayAnswer,
} from "./grandslam"
export type { AccountWays, AppToken, AskCode, CodeFailure, CodePrompt, CodeWay, SmsSent } from "./grandslam"

// --- the developer portal, opened with a token --------------------------------------------------

export { APP_GROUP_FEATURE, PortalClient } from "./portal"
export type { AppGroup, AppId, AppIdListing, CapabilityResult, DeveloperCertificate, DevicePlatform, Team } from "./portal"

// --- the signing identity: the key we keep, and the certificate Apple issues for it -------------

export {
  ensureSigningIdentity, isOurCertificate, loadOrCreateSigningKey, MACHINE_NAME, savedSigningKey,
  SigningKeyUnreadableError,
} from "./identity"

// --- what the sign-in got from Apple, in a file that holds no personal data ---------------------

export { logHost, outcomeOf, recentSignInLines, recordSignIn, signInLogPath, trimLog } from "./diagnostics"

// --- the session between runs ------------------------------------------------------------------

export {
  clearSession, expireSession, isSessionUsable, loadSession, migrateSessionsToKeychain, needsSignIn, saveSession, verdictFor,
} from "./session"
export { SessionAnisetteError, openSessionAnisette, sessionAnisetteHost } from "./session-anisette"

// --- the Apple IDs this device knows, and which one is in use ----------------------------------

export {
  activeAccount, dropAccount, forgetTeam, loadAccounts, loadAppIdQuota, loadIneligibleCapabilities, loadTeam,
  migrateAccountStateToKeychain, rememberAccount, saveAppIdQuota, saveIneligibleCapabilities, saveTeam,
  type AppIdQuota,
} from "./accounts"

// --- the account hand-off: what SideStore imports to reuse our certificate ---------------------

export { buildSideconf, sideconfBytes, SIDECONF_FILE_NAME, importsAccountConfigSilently } from "./sideconf"
export type { SideconfOptions } from "./sideconf"

// --- what a caller writes with: the sign package's key types -----------------------------------

export type { RsaJwk } from "../sign"
