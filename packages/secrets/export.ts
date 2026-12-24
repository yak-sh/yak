// A vault as one file its owner can keep: every secret and the salt, encrypted
// to age recipients (https://age-encryption.org). Whoever holds a recipient's
// identity can put it all back into another vault, under whatever key that one
// encrypts with, or read it with the `age` command.
//
// The salt goes with the secrets because a sentinel is a handle hashed under
// it: without it a restored vault would answer to none of the sentinels apps
// and machines already hold.
//
// Trash is left out. An export is what the vault answers with now.

import { armor, Decrypter, Encrypter } from 'age-encryption'
import type { Eid } from '@yaks/graph'
import { type Clock, fromBase64, system, toBase64 } from '@yaks/fp'
import type { Sealed, Vault } from './vault.ts'

/** What an export holds once it is open. */
export type Export = {
  /** when it was made, as an ISO time */
  at: string
  /** the vault's salt, in base64 */
  salt: string
  secrets: [Eid, Sealed][]
}

// How many secrets are sealed in one trip.
let TRIP = 50

/** Everything `vault` keeps, as armored age text any one of `recipients`
 * (`age1…`) can open. */
export let exported = async (
  vault: Vault,
  recipients: readonly string[],
  clock: Clock = system,
): Promise<string> => {
  let to = new Encrypter()
  for (let one of recipients) to.addRecipient(one)
  let whole: Export = {
    at: new Date(clock.now()).toISOString(),
    salt: toBase64(await vault.salt()),
    secrets: await vault.all(),
  }
  return armor.encode(await to.encrypt(JSON.stringify(whole)))
}

/** An export read with an `identity` (`AGE-SECRET-KEY-…`) it was made for. */
export let opened = async (text: string, identity: string): Promise<Export> => {
  let by = new Decrypter()
  try {
    by.addIdentity(identity)
  } catch {
    // What the decoder throws can quote the identity.
    throw new Error('that is not an age identity (AGE-SECRET-KEY-…)')
  }
  return JSON.parse(await by.decrypt(armor.decode(text), 'text'))
}

let sealAll = async (vault: Vault, entries: [Eid, Sealed][]) => {
  if (!vault.sealMany) {
    for (let [eid, sealed] of entries) await vault.seal(eid, sealed)
    return
  }
  for (let at = 0; at < entries.length; at += TRIP) {
    let results = await vault.sealMany(entries.slice(at, at + TRIP))
    for (let r of results) if (r.status == 'rejected') throw r.reason
  }
}

/** Put an export back into `vault`: its salt, then each secret under its own
 * entity id with its handle and terms. Answers what it restored. Meant for an
 * empty vault, so after a lost key a new database: rows the lost key encrypted
 * would still fail `all` and `trash`. Running it again after a failure is
 * safe. */
export let restored = async (
  vault: Vault,
  text: string,
  identity: string,
): Promise<Export> => {
  let whole = await opened(text, identity)
  await vault.resalt(fromBase64(whole.salt))
  await sealAll(vault, whole.secrets)
  return whole
}
