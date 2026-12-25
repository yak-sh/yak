// A domain a space bought outlives the space. It is paid for and registered in
// the platform's registrar account, so erasing the space keeps it for the
// person who confirmed. This is which of their spaces takes it, and what they
// are told.
import { day } from '@yaks/ui/relative'

/** A space as a domain kept from an erased one reads it. */
export type Space = { eid: string; slug: string; trashed?: unknown }

/** What the host says of its spaces and its addresses. */
export type Lent<S extends Space = Space> = {
  /** the platform's own space, which takes nobody's domain */
  platform: (space: S) => boolean
  /** a space on a paid plan */
  paid: (space: S) => boolean
  /** whether a space's plan serves a domain */
  serves: (space: S) => boolean
  /** the address a space answers at */
  spaceHost: (slug: string) => string
  /** where an owner writes to move a domain away */
  replyTo: string
}

export type Bought = { eid: string; name: string; expires?: string }

type Order = {
  eid: string
  order: { name: string; live?: boolean }
  registered?: { expires?: string }
  refused?: string
  renewal?: { expires: string; checkout?: string; credit?: number }
}

// Past its year with no renewal paid for it, which would carry it past.
let lapsed = ({ registered, renewal }: Order, now: number) =>
  Date.parse(registered?.expires ?? '') <= now &&
  !(renewal?.expires == registered?.expires &&
    (renewal?.checkout || renewal?.credit))

/** The domains a space's `orders` still hold: paid with money, not refused, and
 * not past their year with no renewal paid.
 *
 * ```ts
 * import { boughtOf } from '@yaks/domains/erasure'
 * import { equal } from '@yaks/testing'
 * let order = (eid: string, live: boolean, expires?: string) => ({
 *   eid,
 *   order: { name: `${eid}.com`, live },
 *   ...expires ? { registered: { expires } } : {},
 * })
 * let now = Date.parse('2026-06-01')
 * let held = boughtOf([
 *   order('a', true, '2027-01-01'),
 *   order('b', false),
 *   order('c', true, '2026-01-01'),
 * ], now)
 * equal(held, [{ eid: 'a', name: 'a.com', expires: '2027-01-01' }])
 * ```
 */
export let boughtOf = (orders: Order[], now: number = Date.now()): Bought[] =>
  orders.filter((o) => o.order.live && !o.refused && !lapsed(o, now))
    .map((o) => ({
      eid: o.eid,
      name: o.order.name,
      ...o.registered?.expires ? { expires: o.registered.expires } : {},
    }))

/** Whether `host` is one of the domains bought, or a name below one. */
export let under = (host: string, bought: Bought[]): boolean =>
  bought.some((b) => host == b.name || host.endsWith(`.${b.name}`))

export type Owning<S extends Space = Space> = {
  spaces: (person: string, role: 'owner') => Promise<S[]>
  owners: (space: S) => Promise<string[]>
}

/** The space a domain kept for `person` moves to: one they own, out of the
 * trash, one they alone own before a shared one, then a paid one. `leaving` is
 * the space being erased. */
export let home = async <S extends Space>(
  dir: Owning<S>,
  lent: Pick<Lent<S>, 'platform' | 'paid'>,
  person: string,
  leaving?: string,
): Promise<S | undefined> => {
  let mine: { space: S; alone: boolean }[] = []
  for (let space of await dir.spaces(person, 'owner')) {
    if (space.eid == leaving || space.trashed || lent.platform(space)) continue
    let alone = (await dir.owners(space)).every((p) => p == person)
    mine.push({ space, alone })
  }
  let rank = (m: typeof mine[number]) =>
    (m.alone ? 2 : 0) + (lent.paid(m.space) ? 1 : 0)
  return mine.sort((a, b) => rank(b) - rank(a))[0]?.space
}

let until = (b: Bought) =>
  b.expires ? `registered until ${day(b.expires, 'UTC')}` : 'registered'

let away = (lent: Pick<Lent, 'replyTo'>) =>
  `To move it to another registrar, write to ${lent.replyTo}.`

/** What an owner is told of a bought domain before their space is erased. */
export let erasedLine = <S extends Space>(
  b: Bought,
  to: S | undefined,
  lent: Lent<S>,
): string =>
  `${b.name} is not erased: it stays yours, ${until(b)}. ` +
  (to
    ? `It moves to ${lent.spaceHost(to.slug)} and serves nothing until you ` +
      "choose an app for it on that space's Domains page. "
    : 'It serves nothing and is held for you until you own another space, ' +
      'then moves there. It cannot be renewed before that. ') +
  (to && lent.serves(to)
    ? ''
    : 'Serving it takes the Plus plan or the Pro plan. ') +
  away(lent)

/** What an owner is told of a bought domain before their space is trashed. */
export let trashedLine = (b: Bought, lent: Pick<Lent, 'replyTo'>): string =>
  `${b.name} stays yours, ${until(b)}. While the space is in the trash it ` +
  `serves nothing, and only a renewal already paid for goes through. ` +
  away(lent)

/** Where a bought domain went, once the space is erased. */
export let movedLine = <S extends Space>(
  b: Bought,
  to: S | undefined,
  lent: Pick<Lent, 'spaceHost'>,
): string =>
  to
    ? `${b.name} is still yours and moves to ${lent.spaceHost(to.slug)}.`
    : `${b.name} is still yours, held until you own another space.`
