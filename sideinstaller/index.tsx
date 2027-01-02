// Entry point. Everything before the first render is here: the permission prompts, the saved
// language, and presenting the shell (`lib/ui/`).
import { Script, Navigation } from "scripting"
import { migrateAccountStateToKeychain, migrateSessionsToKeychain } from "./lib/account-state"
import { migrateCustomCertStateToKeychain } from "./lib/cert-state"
import { initI18n } from "./lib/i18n"
import { RootView, adoptJitRequest, adoptSharedIpa, announceKeychainMigration } from "./lib/ui"
import { closeMainSession, handJitToMainSession, readJitRequest, serveMainSession } from "./lib/main-session"
import { requestAppAccess } from "./lib/permissions"

async function run() {
  // Ask for everything the script can need up front, here in the entry point where a person
  // is present to answer. `requestAccess` is per-script, so a module doing this itself would
  // raise a prompt nobody can dismiss when the module runs unattended.
  await requestAppAccess()
  const jit = readJitRequest(Script.queryParameters?.jit, Script.queryParameters?.pid)
  if (jit !== null && await handJitToMainSession(jit) !== null) {
    Script.exit()
    return
  }
  // Only now is `Storage` readable; before the grant settles it hands out an empty store.
  await initI18n()
  const moved = migrateSessionsToKeychain() + migrateAccountStateToKeychain() + migrateCustomCertStateToKeychain()
  announceKeychainMigration(moved)
  // Over full screen rather than a sheet: the pages draw their own backdrop from edge to edge, and
  // a sheet would push them into its own rounded card.
  const session = serveMainSession({ importShared: adoptSharedIpa, enableJit: adoptJitRequest })
  try {
    const closed = Navigation.present({ element: <RootView />, modalPresentationStyle: "overFullScreen" })
    if (jit !== null) adoptJitRequest(jit)
    await closed
  } finally {
    closeMainSession(session)
  }
  Script.exit()
}

run()
