import { loadOrCreateSigningKey, SigningKeyUnreadableError } from "./apple"
import { StepError } from "./step-error"

export async function signingKeyFor(email: string): ReturnType<typeof loadOrCreateSigningKey> {
  try {
    return await loadOrCreateSigningKey(email)
  } catch (error) {
    if (error instanceof SigningKeyUnreadableError) throw new StepError("identity.keyUnreadable", { email })
    throw error
  }
}
