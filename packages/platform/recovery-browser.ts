/**
 * Makes a recovery key in the browser (./recovery.ts): an age identity, which
 * the page shows once and never sends, and its public half, the recipient. A
 * script of its own, loaded when a person asks for a key, since age's
 * cryptography is larger than the rest of the page (./connections-browser.ts).
 *
 * @module
 */
import { generateIdentity, identityToRecipient } from 'age-encryption'

/** A recovery key: the half its owner keeps, and the half yaks.app keeps. */
export type RecoveryKey = { identity: string; recipient: string }

/** A new recovery key. */
export let recoveryKey = async (): Promise<RecoveryKey> => {
  let identity = await generateIdentity()
  return { identity, recipient: await identityToRecipient(identity) }
}
