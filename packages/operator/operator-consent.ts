/**
 * A contact card's form in the person's conversation, sent: the number they
 * agree to texts at, then the code texted to it. It is
 * `contactConfirm{number, agreed, code}` written on the proposed contact
 * through the Operator store's `/apply` (yaks.app's operator-api.ts), which
 * does it as theirs and answers the row again, saying where it stands.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'

/** What the card's form says of the proposed contact. */
export type Confirming = {
  contact: string
  number: string
  agreed: boolean
  code: string
}

/** Where the contact stands: confirmed, waiting on the code texted to it, or
 * refused, in words for the person. */
export type Confirmed =
  | { confirmed: string }
  | { pending: true; number: string; message: string }
  | { refused: string }

/** The write a card's form makes.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let said = { contact: 'c1', number: '+12695550142', agreed: true, code: '' }
 * equal(confirmAsked([contactConfirm(said)]), said)
 * equal(confirmAsked([contactConfirm(said), contactConfirm(said)]), undefined)
 * equal(confirmAsked([{ entity: { eid: 'c1' }, doc: {} }]), undefined)
 * ```
 */
export let contactConfirm = (
  { contact, number, agreed, code }: Confirming,
): Bundle => ({
  entity: { eid: contact },
  contactConfirm: { number, agreed, code },
})

/** What `bundles` confirm, when they are one confirmation and nothing else. */
export let confirmAsked = (bundles: Bundle[]): Confirming | undefined => {
  let [b, ...rest] = bundles
  let { number, agreed, code = '' } = (b?.contactConfirm ?? {}) as Partial<
    Confirming
  >
  return !rest.length && b?.entity?.eid && typeof number == 'string' &&
      Object.keys(b).every((k) => k == 'entity' || k == 'contactConfirm')
    ? {
      contact: b.entity.eid,
      number,
      agreed: agreed === true,
      code: String(code),
    }
    : undefined
}

/** The row a confirmation is answered with. */
export let confirmedRow = (contact: string, standing: Confirmed): Bundle => ({
  entity: { eid: contact },
  contactConfirm: standing,
})

/** Where the contact stands, off that row. */
export let confirmedOf = ([row]: Bundle[]): Confirmed =>
  row.contactConfirm as Confirmed
