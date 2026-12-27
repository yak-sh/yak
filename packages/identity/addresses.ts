// The addresses that sign a person in: their `email{address}`, each earlier
// one kept as a `signin_email` key, and their `phone{number}`. What taking one
// off writes, and what putting it back writes, decided in the directory's own
// transaction (./graph.ts `$removeAddress`, `$restoreAddress`).
import type { Bundle } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { keyed, keyEid, unkeyed } from '@yaks/key'
import { consentRemoved } from '@yaks/phone'
import { idOf } from '@yaks/platform/listing'
import { type Built, line } from '@yaks/query'
import { bury, canon, key, type Signin, texted, TRIES } from './signin-rules.ts'

/** An address that signs a person in. `main` is where email to them goes. */
export type Address = { address: string; main?: boolean }

/** How long a removed address can be put back. */
export let UNDO: number = 7 * 24 * 60 * 60_000

/** The line that reads a person with the email and number they wear. */
export let wornLine = (person: string): Built =>
  line`.entity.eid=${person}&.person ?email ?phone`

/** The line that reads the earlier addresses that still sign a person in. */
export let earlierLine = (person: string): Built =>
  line`.signin_email&.key.of=${person} ?created`

type Worn = { email?: { address: string }; phone?: { number: string } }
type Earlier = { key: { value: string }; created?: { at?: string } }

/**
 * Every address that signs a person in, from their row and their
 * `signin_email` keys: where their email goes first, earlier ones newest
 * first, then their number.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { addressesOf } from './addresses.ts'
 * let row = { entity: { eid: 'p' }, email: { address: 'b@x.y' } }
 * let was = { entity: { eid: 'k' }, key: { of: 'p', value: 'a@x.y' } }
 * equal(addressesOf(row, [was]), [
 *   { address: 'b@x.y', main: true },
 *   { address: 'a@x.y' },
 * ])
 * ```
 */
export let addressesOf = (
  row: Bundle | undefined,
  earlier: Bundle[],
): Address[] => {
  let { email, phone } = (row ?? {}) as Worn
  let kept = (earlier as unknown as Earlier[])
    .toSorted((a, b) =>
      (b.created?.at ?? '').localeCompare(a.created?.at ?? '')
    )
    .map((k) => k.key.value)
  return [
    ...email ? [{ address: email.address, main: true }] : [],
    ...kept.filter((a) => a != email?.address).map((address) => ({ address })),
    ...phone ? [{ address: phone.number }] : [],
  ]
}

/** Every address that signs `person` in, read through `query`. */
export let addressesIn = async (
  query: (line: Built) => Promise<Bundle[]>,
  person: string,
): Promise<Address[]> => {
  let [[row], earlier] = await Promise.all([
    query(wornLine(person)),
    query(earlierLine(person)),
  ])
  return addressesOf(row, earlier)
}

/** Taking `address` off `person`: `remain` are the addresses the caller read
 * and wrote to, `eid` the `signin_removed` row their letters' links name. */
export type Removing = {
  person: string
  address: string
  remain: string[]
  eid: string
  until: string
}

/** What a person is told about their only address. */
export let ONLY =
  'That is the only address that signs you in, so it can’t be removed.'

/**
 * What taking an address off writes: the address gone, the next email in its
 * place where it was the one email went to, the row that can put it back, and
 * every sign-in code already sent there out of tries, which ends the link in
 * the same letter. Those rows stay, since they count the hour's letters. A
 * code that proves the address for somebody else's account is theirs and
 * stands. A number takes its consent to texts with it, so a later number never
 * inherits it.
 */
export let removing = (
  { person, address, remain, eid, until }: Removing,
  row: Bundle | undefined,
  earlier: Bundle[],
  codes: Signin[],
): Bundle[] => {
  let all = addressesOf(row, earlier)
  let gone = all.find((a) => a.address == address)
  if (!gone) throw new Refused('That address does not sign you in.')
  let left = all.filter((a) => a != gone)
  if (!left.length) throw new Refused(ONLY)
  if (
    left.length != remain.length ||
    left.some((a) => !remain.includes(a.address))
  ) throw new Refused('Your sign-in addresses just changed. Try again.')
  let phone = texted(address)
  let next = gone.main && left.find((a) => !texted(a.address))?.address
  return [
    ...phone
      ? [{ entity: { eid: person }, phone: null }, ...consentRemoved(person)]
      : gone.main
      ? [{ entity: { eid: person }, email: next ? { address: next } : null }]
      : [],
    ...earlier.some((k) => k.entity.eid == keyEid('signin_email', address))
      ? [unkeyed('signin_email', address)]
      : [],
    {
      entity: { eid },
      signin_removed: {
        person,
        [key(address)]: address,
        ...next ? { promoted: next } : {},
        until,
      },
    },
    ...codes
      .filter(({ signin: s }) => !s.person || idOf(s.person) == person)
      .map((r) => ({
        entity: { eid: r.entity.eid },
        signin: { tries: TRIES },
      })),
  ] as Bundle[]
}

/** A removed address, as its row keeps it. */
export type Removed = {
  person: string
  email?: string
  phone?: string
  promoted?: string
  until: string
}

/** The removal a row keeps, or null for none. */
export let removedOf = (row: Bundle | undefined): Removed | null => {
  let r = row?.signin_removed as Removed | undefined
  return r ? { ...r, person: idOf(r.person) } : null
}

/** What a person is told of a link that can no longer put an address back. */
export let LAPSED_UNDO =
  'This link can’t put the address back any more. It was used already, it is over a week old, or the address it was sent to was removed too.'

/**
 * What putting a removed address back writes, asked from the address `by`,
 * which must still sign the person in: a link in a mailbox since removed puts
 * nothing back. `holders` is who the address signs in now. It takes its old
 * place when nothing but the address promoted at its removal stands there.
 */
export let restoring = (
  eid: string,
  removed: Removed | null,
  by: string,
  row: Bundle | undefined,
  earlier: Bundle[],
  holders: Bundle[],
  now: number,
): Bundle[] => {
  if (
    !removed || Date.parse(removed.until) <= now ||
    !addressesOf(row, earlier).some((a) => a.address == canon(by))
  ) throw new Refused(LAPSED_UNDO)
  let { person, email, phone, promoted } = removed
  if (holders.some((h) => h.entity.eid != person)) {
    throw new Refused(
      'That address now signs in to another account, so it can’t be put back on yours.',
    )
  }
  let worn = (row ?? {}) as Worn
  if (phone && worn.phone && worn.phone.number != phone) {
    throw new Refused(
      'Another mobile number has taken its place on your account, so it can’t be put back.',
    )
  }
  let at = worn.email?.address
  return [
    bury(eid),
    ...holders.length
      ? []
      : phone
      ? [{ entity: { eid: person }, phone: { number: phone } }]
      : !at || at == promoted
      ? [
        { entity: { eid: person }, email: { address: email! } },
        ...at ? [keyed('signin_email', person, at)] : [],
      ]
      : [keyed('signin_email', person, email!)],
  ]
}
