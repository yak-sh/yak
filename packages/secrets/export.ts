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
//
// A host whose vault is shared by several owners exports one owner's part
// (`packed`): their secrets, without the salt, which would let its holder work
// out the sentinels of everyone else's.

import { armor, Decrypter, Encrypter } from 'age-encryption'
import type { Eid } from '@yaks/graph'
import { type Clock, fromBase64, system, toBase64 } from '@yaks/fp'
import type { Sealed, Vault } from './vault.ts'

/** What an export holds once it is open. */
export type Export = {
  /** when it was made, as an ISO time */
  at: string
  /** the vault's salt, in base64; none in an export of part of a vault */
  salt?: string
  secrets: [Eid, Sealed][]
  /** the credentials its host was started with, by name, among them the key
   * its vault encrypts under: never sealed into a vault by `restored` */
  worker?: Record<string, string>
}

// How many secrets are sealed in one trip.
let TRIP = 50

let sealedTo = async (text: string, recipients: readonly string[]) => {
  let to = new Encrypter()
  for (let one of recipients) to.addRecipient(one)
  return armor.encode(await to.encrypt(text))
}

/** Whether an export can be encrypted to `recipients` together: each one is an
 * age recipient, and all are of one sort, since age refuses to mix
 * post-quantum (`age1pq1…`) and classic (`age1…`) ones. */
export let accepts = async (
  recipients: readonly string[],
): Promise<boolean> => {
  if (!recipients.length) return false
  try {
    await sealedTo('', recipients)
    return true
  } catch {
    return false
  }
}

/** What an export holds, as armored age text any one of `recipients`
 * (`age1…`) can open. */
export let packed = (
  whole: Omit<Export, 'at'>,
  recipients: readonly string[],
  clock: Pick<Clock, 'now'> = system,
): Promise<string> =>
  sealedTo(
    JSON.stringify(
      { at: new Date(clock.now()).toISOString(), ...whole } satisfies Export,
    ),
    recipients,
  )

/** Everything `vault` keeps, as armored age text any one of `recipients`
 * (`age1…`) can open. */
export let exported = async (
  vault: Vault,
  recipients: readonly string[],
  clock: Clock = system,
): Promise<string> =>
  packed(
    { salt: toBase64(await vault.salt()), secrets: await vault.all() },
    recipients,
    clock,
  )

/** An export read with an `identity` (`AGE-SECRET-KEY-…`) it was made for. */
export let opened = async (text: string, identity: string): Promise<Export> => {
  let by = new Decrypter()
  try {
    by.addIdentity(identity)
  } catch {
    // What the decoder throws can quote the identity.
    throw new Error('that is not an age identity (AGE-SECRET-KEY-…)')
  }
  let said = await by.decrypt(armor.decode(text), 'text')
  try {
    return JSON.parse(said)
  } catch {
    // What the parser throws can quote what was decrypted.
    throw new Error('it opens, but is not an export of a vault')
  }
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

/** Put an export back into `vault`: its salt where it has one, then each secret
 * under its own entity id with its handle and terms. Answers what it restored. Meant for an
 * empty vault, so after a lost key a new database: rows the lost key encrypted
 * would still fail `all` and `trash`. Running it again after a failure is
 * safe. */
export let restored = async (
  vault: Vault,
  text: string,
  identity: string,
): Promise<Export> => {
  let whole = await opened(text, identity)
  if (whole.salt) await vault.resalt(fromBase64(whole.salt))
  await sealAll(vault, whole.secrets)
  return whole
}
