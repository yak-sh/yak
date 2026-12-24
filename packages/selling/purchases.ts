// A space's purchase of a priced app (D-464): the checkout that sells a copy
// on the maker's own payment account, and the one `purchase{of, space, buyer,
// checkout, subscription, until, version}` row a paid one leaves. The buyer coming back
// and the provider's webhook both end at `record`, so whichever hears of the
// payment first writes the row and the other finds it there.
//
// The maker owns the payment account, so what a checkout on it carries is
// believed only about an app of the maker's own space.
import type { Bundle } from '@yaks/graph'
import { Stale, token } from '@yaks/graph/guard'
import { type Line, line } from '@yaks/query'
import type { Paid, Sale, Shops, Term } from '@yaks/host/payments'
import { CallError } from '@yaks/tools/errors'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Host, url } from '@yaks/platform/host'
import { paid } from '@yaks/platform/plans'
import { amount, priceTag } from '@yaks/text/money'
import { type Price } from './price.ts'
import { installAt } from '@yaks/platform/routes'

/** A purchase as its row holds it. `until` is empty for a price paid once. */
export type Purchase = {
  of: string
  space: string
  buyer?: string | null
  checkout: string
  subscription?: string | null
  until?: string | null
  version?: number | null
}

/** The directory, as a purchase reads and writes it. */
export type Purchases = {
  read: (query: Line) => Promise<Bundle[]>
  stamp: (patch: { entities: Bundle[] }) => Promise<Bundle[]>
}

let purchaseOf = (row?: Bundle) => row?.purchase as Purchase | undefined

/** Whether what was paid for still holds.
 *
 * ```ts
 * import { current } from '@yaks/selling/purchases'
 * import { equal } from '@yaks/testing'
 * let now = Date.parse('2026-12-22')
 * let paid = { of: 'app', space: 'ann', checkout: 'cs_1' }
 * equal(current(paid, now), true)
 * equal(current({ ...paid, until: '2027-01-22T00:00:00Z' }, now), true)
 * equal(current({ ...paid, until: '2026-11-22T00:00:00Z' }, now), false)
 * equal(current(undefined, now), false)
 * ```
 */
export let current = (
  held: Pick<Purchase, 'checkout' | 'until'> | undefined,
  now: number,
): boolean => !!held && (!held.until || Date.parse(held.until) > now)

/** What `space` bought of the app `of`, lapsed or not. */
export let purchased = async (
  dir: Pick<Purchases, 'read'>,
  of: string,
  space: string,
): Promise<Purchase | undefined> =>
  purchaseOf(
    (await dir.read(line`.purchase.of=${of}&.purchase.space=${space}`))[0],
  )

/** The checkout that sells one copy: `maker` is the selling space, `space`
 * the one the copy goes to. */
export let copySale = (at: {
  app: string
  title: string
  price: Price
  version: number
  maker: string
  space: string
  buyer: string
  bps: number
  email?: string
  done: string
  cancel: string
}): Sale => ({
  lines: [{ name: at.title, cents: at.price.cents, qty: 1 }],
  currency: 'usd',
  // One open checkout for each app, space and buyer, so two are never both paid.
  reference: [at.app, at.space, at.buyer].join('_'),
  ...at.price.interval ? { per: at.price.interval, cardOnly: true } : {},
  bps: at.bps,
  ...at.email ? { email: at.email } : {},
  done: at.done,
  cancel: at.cancel,
  tags: {
    space: at.maker,
    purchase: at.app,
    purchase_space: at.space,
    buyer: at.buyer,
    fee: String(at.bps),
    version: String(at.version),
  },
})

/** What became of a paid checkout. `paid twice` is one that bought nothing:
 * the space already holds a current purchase through another checkout. */
export type Recorded = 'purchased' | 'unchanged' | 'paid twice'

// What hearing of a paid checkout comes to. One paid once is written once, so
// hearing of it again never reopens what has since ended, and the first of two
// that are both current keeps the row, so the one to refund is always the one
// just heard.
let verdict = (
  held: Purchase | undefined,
  next: Purchase,
  now: number,
): Recorded =>
  held?.checkout == next.checkout
    ? !next.subscription || held.until == next.until ? 'unchanged' : 'purchased'
    : !current(held, now)
    ? 'purchased'
    : current(next, now)
    ? 'paid twice'
    : 'unchanged'

/** Write what a paid checkout bought. `term` reads the subscription it
 * started. */
export let record = async (
  dir: Purchases,
  sale: Pick<Paid, 'checkout' | 'subscription' | 'tags'>,
  term: (subscription: string) => Promise<Term | null>,
  now: number,
): Promise<Recorded> => {
  let { purchase: of, purchase_space: space, buyer } = sale.tags
  let { checkout, subscription } = sale
  let until = subscription ? (await term(subscription))?.until : null
  // An empty `until` means bought for good, so an unread term is no purchase.
  if (subscription && !until) {
    throw new CallError(
      'unavailable',
      'The payment went through, and its subscription is not ready yet. Try again in a minute.',
    )
  }
  let next = {
    of,
    space,
    buyer: buyer || null,
    checkout,
    subscription: subscription ?? null,
    until: until ?? null,
    version: Number(sale.tags.version) || null,
  }
  for (let attempt = 0;; attempt++) {
    let held = await purchased(dir, of, space)
    let did = verdict(held, next, now)
    if (did != 'purchased') return did
    try {
      // Two checkouts heard at once both find no row; the guard has the later
      // writer look again rather than write over the first.
      await dir.stamp({
        entities: [{
          entity: { eid: '$purchase' },
          purchase: next,
          $was: { purchase: { checkout: token(held?.checkout ?? null) } },
        }],
      })
      return did
    } catch (e) {
      if (!(e instanceof Stale) || attempt == 2) throw e
    }
  }
}

/** What the maker is told of a payment that bought nothing, so they can give
 * it back: `provider` is where they do.
 *
 * ```ts
 * import { paidTwice } from '@yaks/selling/purchases'
 * import { equal } from '@yaks/testing'
 * let sale = { checkout: 'cs_2', payment: 'pi_2', total: 4000, email: 'bo@example.com' }
 * equal(paidTwice(sale, { app: 'Coach', space: 'bo', provider: 'Stripe' }), {
 *   id: 'paid-twice|cs_2',
 *   subject: 'Coach: bo@example.com paid twice',
 *   words: 'bo@example.com paid $40 for a copy of Coach for bo, which had already bought it. This payment bought nothing. Refund it in Stripe: pi_2.',
 * })
 * equal(
 *   paidTwice({ ...sale, payment: '', subscription: 'sub_2' }, { app: 'Coach', space: 'bo', provider: 'Stripe' }).words,
 *   'bo@example.com paid $40 for a copy of Coach for bo, which had already bought it. This payment bought nothing, and its subscription will charge them again. Cancel and refund it in Stripe: sub_2.',
 * )
 * ```
 */
export let paidTwice = (
  sale: Pick<
    Paid,
    'checkout' | 'payment' | 'subscription' | 'total' | 'email'
  >,
  at: { app: string; space: string; provider: string },
): { id: string; subject: string; words: string } => {
  let who = sale.email || 'Someone'
  let fix = sale.subscription
    ? ', and its subscription will charge them again. Cancel and refund it'
    : '. Refund it'
  return {
    id: `paid-twice|${sale.checkout}`,
    subject: `${at.app}: ${who} paid twice`,
    words: `${who} paid ${amount(sale.total)} for a copy of ${at.app} for ` +
      `${at.space}, which had already bought it. This payment bought ` +
      `nothing${fix} in ${at.provider}: ${
        sale.subscription || sale.payment || sale.checkout
      }.`,
  }
}

/** Move a purchase to what its subscription is now paid through. A purchase
 * since made through another checkout is not this subscription's to move. */
export let renew = async (
  dir: Purchases,
  subscription: string,
  term: () => Promise<Term | null>,
): Promise<string> => {
  for (let attempt = 0;; attempt++) {
    let [row] = await dir.read(line`.purchase.subscription=${subscription}`)
    let held = purchaseOf(row)
    // Its checkout, heard later, reads the term as it then stands.
    if (!held) return 'no purchase for that subscription'
    let until = (await term())?.until
    if (!until || until == held.until) return 'unchanged'
    try {
      await dir.stamp({
        entities: [{
          entity: { eid: row.entity.eid },
          purchase: { until },
          $was: {
            purchase: {
              subscription: token(subscription),
              until: token(held.until ?? null),
            },
          },
        }],
      })
      return 'purchase updated'
    } catch (e) {
      if (!(e instanceof Stale) || attempt == 2) throw e
    }
  }
}

/** A published app with the space that sells it. */
export type Offered = { space: Space; app: App }

/** The page where a person buys `name` for the space `slug`. */
export let buyAt = (name: string, slug: string, env: Host = {}): string =>
  url(env, `${installAt(name)}&space=${encodeURIComponent(slug)}`)

/** An install refused because its space holds no current purchase. It names
 * where to buy one, and carries the space the copy would have gone to. */
export class Unbought extends CallError {
  space: Space
  constructor(name: string, price: Price, space: Space, env: Host = {}) {
    super(
      'conflict',
      `${name} costs ${priceTag(price)}, and ${space.slug} has no current ` +
        'purchase of it.',
      `Nothing was installed or charged. Give the person this link to buy it: ${
        buyAt(name, space.slug, env)
      } They pay there, and the copy is installed when they come back.`,
    )
    this.space = space
  }
}

/** Those of `spaces` that have to buy this app before they install a copy.
 * The space that sells it and that space's owners hold its code already. */
export let owing = async (
  dir: Pick<Purchases, 'read'> & {
    owners: (space: Space) => Promise<string[]>
  },
  { space: maker, app }: Offered,
  spaces: Space[],
  person: string,
  now: number,
): Promise<Space[]> => {
  let others = spaces.filter((s) => s.eid != maker.eid)
  if (!app.published?.price || !others.length) return []
  let [rows, owners] = await Promise.all([
    dir.read(
      line`.purchase.of=${app.eid}&.purchase.space=${others.map((s) => s.eid)}`,
    ),
    dir.owners(maker),
  ])
  if (owners.includes(person)) return []
  let held = new Set(
    rows.flatMap((row) => {
      let bought = purchaseOf(row)
      return bought && current(bought, now) ? [bought.space] : []
    }),
  )
  return others.filter((s) => !held.has(s.eid))
}

/** Open the checkout that sells `space` a copy, and answer its address. */
export let buyCopy = async (
  shops: Pick<Shops, 'on' | 'checkout' | 'minimum'>,
  { space: maker, app }: Offered,
  at: { space: Space; buyer: string; bps: number; email?: string | null },
  env: Host = {},
): Promise<string> => {
  let { name, price, version } = app.published!
  let { seller } = maker
  // The house's own account takes no subscriptions (@yaks/stripe/shops).
  if (
    !shops.on() || !seller?.ready || !paid(maker.tier) ||
    price!.interval && !seller.account ||
    price!.cents < shops.minimum('usd')
  ) {
    throw new CallError(
      'conflict',
      `${app.title} can't be bought right now: its maker is not taking payments. Nothing was charged.`,
    )
  }
  let back = buyAt(name, at.space.slug, env)
  return await shops.checkout(seller.account ?? '', {
    ...copySale({
      app: app.eid,
      title: app.title,
      price: price!,
      version,
      maker: maker.eid,
      space: at.space.eid,
      buyer: at.buyer,
      bps: seller.house ? 0 : at.bps,
      ...at.email?.includes('@') ? { email: at.email } : {},
      done: `${back}&maker=${maker.eid}&checkout={CHECKOUT_SESSION_ID}`,
      cancel: back,
    }),
    descriptor: maker.title || maker.slug,
  })
}

/** Record a checkout heard on `maker`'s account, from the buyer's return or
 * the webhook. Answers what became of it, in a word the webhook's log keeps. */
export let boughtCopy = async (
  dir: Purchases & { appAt: (eid: string) => Promise<Offered | null> },
  shops: Pick<Shops, 'term'>,
  maker: Space,
  account: string,
  sale: Paid,
  now: number,
): Promise<Recorded | 'not paid' | 'not their app'> => {
  if (!sale.paid) return 'not paid'
  let { purchase: of, purchase_space: space } = sale.tags
  if (!of || !space || (await dir.appAt(of))?.space.eid != maker.eid) {
    return 'not their app'
  }
  return await record(dir, sale, (id) => shops.term(account, id), now)
}

/** What a buyer coming back from a checkout is owed. */
export type Returned =
  /** the app it sold, and the release that was on offer then */
  | { did: 'bought'; offer: Offered; space: string; held: Purchase }
  /** paid for, and the app is no longer the maker's to give */
  | { did: 'gone'; maker: Space; space: string }
  | { did: 'not paid'; processing: boolean }
  | { did: 'unknown' }

/** Read back what the checkout `checkout` sold, recording it if the webhook
 * has not. The app is found from the purchase or the paid checkout, never by
 * its published name, which its maker can change or withdraw in between.
 * `maker` comes off the buyer's address, so the checkout has to name it too. */
export let returned = async (
  dir: Purchases & { appAt: (eid: string) => Promise<Offered | null> },
  shops: Pick<Shops, 'paid' | 'term'>,
  maker: Space | null,
  checkout: string,
  now: number,
): Promise<Returned> => {
  let kept = purchaseOf(
    (await dir.read(line`.purchase.checkout=${checkout}`))[0],
  )
  if (kept && current(kept, now)) {
    let offer = await dir.appAt(kept.of)
    if (offer) return { did: 'bought', offer, space: kept.space, held: kept }
  }
  // No account means the house's, which is only a house seller's to read.
  let account = maker?.seller?.account ?? ''
  let sale = account || maker?.seller?.house
    ? await shops.paid(account, checkout)
    : null
  if (!sale || !sale.tags.purchase || sale.tags.space != maker!.eid) {
    return { did: 'unknown' }
  }
  let did = await boughtCopy(dir, shops, maker!, account, sale, now)
  if (did == 'not paid') return { did, processing: !!sale.processing }
  let { purchase: of, purchase_space: space } = sale.tags
  let [offer, held] = did == 'not their app'
    ? []
    : await Promise.all([dir.appAt(of), purchased(dir, of, space)])
  return offer && held
    ? { did: 'bought', offer, space, held }
    : { did: 'gone', maker: maker!, space }
}

/** A sold app as an install takes it once its maker has withdrawn the offer:
 * the release it was sold at, with nothing left to pay. */
export let soldOffer = (
  { space, app }: Offered,
  version: number,
): Offered => ({
  space,
  app: {
    ...app,
    // The maker's friends are not the buyer's.
    access: app.access == 'friends' ? 'private' : app.access,
    published: { name: app.slug, version, at: '', about: '', price: null },
  },
})
