// The paid tiers (D-32751, T-33125; the Pro plan, D-134567): what a
// space pays, its two doors — checkout and the customer portal — and what a
// subscription changing, as the payment provider heard it at its webhook door
// (payment-doors.ts), does to a space's plan. The provider is the plans
// config.ts `payments` lends (payments.ts, @yaks/host/payments): it mints a
// payer, opens its hosted checkout and portal, and reads a subscription into
// `{id, payer, tier, status, until, ending}`, deciding which tier a price
// buys and where a status stands. What a space may buy, who may buy it, and
// every refusal a person reads are this file's.
//
// The one idea: `plan` on a space is a function of one subscription, never a
// running total of the events that arrived. Every webhook ends at
// `planOf(sub)` — derive the whole row, then write what moved. That is what
// makes an at-least-once, out-of-order delivery safe, and it is why there is no
// state machine here: a replay derives the same row and writes nothing, a late
// event is refused by `stale`, and nothing can walk a cancelled plan back to
// paid by arriving in the wrong order.
//
// A different subscription replaces this one only with a better standing.
// When the one holding the plan ends, the provider's other paid subscriptions
// are read before the plan falls to free.
//
// Within one subscription, two rules make `stale`:
//
//   1. A subscription this row has already seen end is never revived. The
//      provider never moves a subscription out of `ended`, so an event that
//      says otherwise is an older one that took a slower road — deleted before
//      an older update is the ordinary case, and a timestamp comparison is not
//      what should decide whether somebody's cancelled plan comes back.
//   2. Otherwise the newest event wins: an event created before the one that
//      wrote the row is dropped.
//
// Nothing here may fail quietly. A signature we cannot verify, a checkout we
// cannot create, a subscription of ours we cannot attribute to a space — each
// is reported to the tracker (defects.ts `defect`), not a line on a log nobody
// opens.
//
// An organization that pays by check or bank transfer asks for its yearly plan
// by invoice instead (`invoice`, T-163754): the provider sends the invoices,
// and the plan follows the subscription that makes them as it does one paid
// at checkout. Asking starts nothing: the subscription awaits its first
// invoice's payment, and the event saying it was paid starts the plan. Its
// first row is written from the subscription made, awaiting, so the space
// knows its payer and no second ask makes a second subscription.
//
// Use past the plan (T-7075) rides the subscription: once its owner sets a
// cap, the subscription carries the provider's metered item (`setCap`), and
// the hourly sweep tells the provider the cents drawn past the budget since
// it last told it (`bill`), so they are billed on the plan's next invoice.
// Nothing is bought ahead, and nothing is billed past the cap.
//
// The kernel writes `plan` and no client ever can: every property is stamped in
// the vocabulary, so `admitted()` drops them off any write that does not carry
// the kernel flag. `tier` is what usage.ts `ceilings()` reads, and a tier a
// person could write is a person who can lift their own ceilings.
import type {
  Bought,
  Changed,
  Plans,
  RecurringAddOn,
  Tags,
} from '@yaks/host/payments'
import {
  invoiceKey,
  invoicing,
  requestInvoice,
} from '@yaks/platform/plan-invoice'
import { manageAt, planSettings } from '@yaks/platform/routes'
import type { Want } from '@yaks/platform/payment-rows'
import {
  alreadyPaid,
  awaiting,
  badCap,
  badTo,
  bought,
  DUE,
  elsewhere,
  freeThrough,
  holds,
  INVOICED,
  lost,
  moved,
  none,
  planOf,
  stale,
  type Stands,
  strength,
  type To,
  wanted,
} from '@yaks/platform/billing'
import * as dirPart from './directory.ts'
import { directory, stamp } from './directory.ts'
import type { Plan, Space } from '@yaks/platform/directory-types'
import { CURRENCY, paid, planName, STORES_MORE } from '@yaks/platform/plans'
import { bound, type Env } from './env.ts'
import { apex, type Host } from '@yaks/platform/host'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { type Metered, OVERAGE, unbilled } from '@yaks/platform/meter'

import { step } from './funnel.ts'
import { sessionAt } from './session.ts'
import { defect } from '@yaks/workerd/defects'
import { plans } from './payments.ts'
import { CallError } from '@yaks/tools/errors'
import {
  dollars as price,
  offerLine,
  type Order,
  ordered,
  remaining,
  sold as onSale,
} from '@yaks/domains'
import { HOST, others } from '@yaks/domains/attach'
import { domainsFull } from '@yaks/platform/standing'
import {
  included as domainsWith,
  registrationOf,
  registryOf,
} from './domains.ts'
import {
  boughtRenewal,
  choiceOf,
  paidReceipt,
  refuseRenewal,
  renewalRefunded,
} from './domain-renewal.ts'
import { keepName } from './names.ts'
import { meta } from './speaks.ts'
import { heard as told } from './owner-news.ts'
import * as news from '@yaks/platform/owner-news'

// ---- who this subscription belongs to ------------------------------------

type Dir = ReturnType<typeof directory>

// The space a subscription is about. The subscription's own tags are the
// answer we put there at checkout, so they are the one that always works; the
// payer is the fallback for a subscription minted any other way, and it
// works because a space keeps one payer for its whole life.
let whose = async (
  dir: Dir,
  at: { space?: string; customer?: string },
): Promise<Space | null> => {
  if (at.space) {
    let mine = await dir.at(at.space)
    if (mine) return mine
  }
  return at.customer ? await dir.payer(at.customer) : null
}

// What every object the provider makes for a space carries: the space, and
// the apex it was bought on. One sandbox serves staging and every probe
// kernel, and each of them hears the others' events; a space eid names nothing
// outside the store that made it, so without the apex a probe's purchase reads
// on staging as money nobody owns.
let tagsOf = (env: Host, space: Space): Tags => ({
  space: space.eid,
  slug: space.slug,
  apex: apex(env),
})

// ---- the doors -----------------------------------------------------------

let json = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

let dirOf = (env: Env) => directory(bound(env.DIRECTORY, dirPart.fetch, env))

// Who is buying: the platform session cookie, and nothing else. Deliberately
// not identity.ts's `withAuth`, which also answers an agent's OAuth bearer —
// these two doors belong to the signed-in web surface, and an agent that
// cannot reach them cannot be talked into starting a purchase (C-33033 on
// D-32751). It also keeps the oauth provider off this module's import graph,
// which is what lets its seams be tested without a runtime.
let buyer = async (env: Env, req: Request) => {
  return (await sessionAt(req, env))?.person ?? null
}

// The payer this space pays as, minted the first time it needs one and kept
// forever after — so a person who opens checkout twice does not leave two
// payers behind, and every later event about them finds the space by
// `plan.customer` even when its tags do not survive.
let payerFor = async (
  env: Env,
  lent: Plans,
  space: Space,
  email: string,
  dir: Dir,
) => {
  if (space.plan?.customer) return space.plan.customer
  let customer = await lent.payer({
    key: `payer|${space.eid}`,
    email,
    name: space.title,
    tags: tagsOf(env, space),
  })
  await dir.stamp({
    entities: [{ entity: { eid: space.eid }, plan: { customer } }],
  })
  // The row we just wrote, so the caller reads a space that knows its payer.
  space.plan = { ...(space.plan ?? none), customer }
  return customer
}

let waitingOn = (space: Space) =>
  `${space.slug}'s plan is waiting on its first invoice, and starts when it ` +
  `is paid; Manage billing shows it`

export { planName } from '@yaks/platform/plans'
export {
  badCap,
  badTo,
  billedTo,
  bought,
  CAP,
  DUE,
  elsewhere,
  freeThrough,
  INVOICED,
  lost,
  moved,
  planCard,
  planOf,
  stale,
  type Stands,
  type To,
  wanted,
} from '@yaks/platform/billing'

// Start a subscription. Answers the URL to send the person to, and nothing
// else: this door is reachable from a signed-in page only, never from a tool.
export let checkout = async (
  env: Env,
  req: Request,
  at?: Space,
  want: Want = { tier: 'plus', per: 'month' },
) => {
  let person = await buyer(env, req)
  if (!person) return json(401, 'unauthorized', 'sign in first')
  let lent = await plans(env)
  if (!lent.offers(want.tier, want.per)) {
    return json(
      503,
      'no_billing',
      `${planName(want.tier)} is not on sale here${
        want.per == 'year' ? ' by the year' : ''
      }`,
    )
  }
  let dir = dirOf(env)
  let space = at ?? await dir.own(person)
  if (await dir.role(space, person) != 'owner') {
    return json(
      403,
      'not_the_owner',
      `only an owner of ${space.slug} may pay for it`,
    )
  }
  // One subscription per space: a second would charge twice. A change of
  // plan is the portal's, where the provider prorates it. A space on the
  // Plus plan free, or trying it, subscribes for after it, the
  // provider's trial lasting as long as the free time.
  let free = freeThrough(space, want.tier)
  if (awaiting(lent, space)) return json(409, 'awaiting', waitingOn(space))
  if (alreadyPaid(space, free)) {
    return json(
      409,
      'already_paid',
      `${space.slug} is already on ${
        planName(space.tier!)
      }; Manage billing changes it`,
    )
  }
  let pending = await invoicing(dir, space.eid)
  if (pending) return json(409, 'invoicing', pending.message)
  let email = await dir.emailAt(person) ?? ''
  try {
    let url = await lent.checkout({
      payer: await payerFor(env, lent, space, email, dir),
      tier: want.tier,
      per: want.per,
      done: `${planSettings(space.slug, env)}?paid=1`,
      cancel: `${planSettings(space.slug, env)}?paid=0`,
      reference: space.eid,
      // Whose checkout it is, so the billing address it asks for is
      // theirs (located.ts `billedTo`).
      tags: { ...tagsOf(env, space), person },
      trial: free,
    })
    step(env, 'checkout', req, { who: email })
    return Response.json({ url })
  } catch (e) {
    defect(e, { request: 'POST /api/billing/checkout' })
    return json(
      502,
      'checkout_failed',
      'We couldn’t open checkout. Your plan hasn’t changed. Try opening checkout again.',
    )
  }
}

// ---- by invoice ------------------------------------------------------------

export let invoice = async (env: Env, req: Request, space: Space, to: To) => {
  let person = await buyer(env, req)
  if (!person) return 'Sign in first'
  let lent = await plans(env)
  if (!lent.offers(INVOICED.tier, INVOICED.per)) {
    return `${planName(INVOICED.tier)} is not on sale here by the year`
  }
  let dir = dirOf(env)
  if (await dir.role(space, person) != 'owner') {
    return `Only an owner of ${space.slug} may pay for it`
  }
  let free = freeThrough(space, INVOICED.tier)
  if (alreadyPaid(space, free)) {
    return `${space.slug} is already on ${
      planName(space.tier!)
    }; Manage billing changes it`
  }
  if (awaiting(lent, space)) return waitingOn(space)
  let bad = badTo(to)
  if (bad) return bad
  let email = await dir.emailAt(person) ?? ''
  try {
    await dir.stamp({ entities: [requestInvoice(space, to, email)] })
  } catch (e) {
    if (!(e instanceof Stale)) throw e
    return 'An invoice is already being prepared or your plan has changed. Check Billing before requesting another invoice.'
  }
  step(env, 'checkout', req, { who: email })
  return null
}

/** The invoiced-plan purchase shared by the Billing page and admin. */
export let invoicePlan = async (
  env: Env,
  dir: Dir,
  space: Space,
  lent: Plans,
  to: To,
  email: string,
  addOn?: RecurringAddOn,
) => {
  let key = invoiceKey(space)
  let payer = await payerFor(env, lent, space, email, dir)
  let previous = addOn &&
    (await lent.subscriptions(payer)).find((sub) =>
      sub.tags.support_contract == addOn.key &&
      lent.standing(sub.status) != 'ended'
    )
  let made = previous
    ? {
      subscription: previous,
      at: new Date(env.CLOCK?.now() ?? Date.now()).toISOString(),
    }
    : await lent.invoice({
      payer,
      ...INVOICED,
      to,
      due: DUE,
      key,
      tags: {
        ...tagsOf(env, space),
        ...addOn ? { support_contract: addOn.key } : {},
      },
      trial: freeThrough(space),
      addOn,
    })
  await follow(
    env,
    dir,
    space,
    planOf(made.subscription, made.at, lent.standing),
    lent.standing,
  )
  return made.subscription
}

// ---- use past the plan ----------------------------------------------------

/** The hard monthly cap its owner set on a space's use past its plan,
 * written; an error a person reads where it is refused. A cap above $0 first
 * has the space's subscription carry the provider's metered item, so what is
 * drawn past the budget is billed on its next invoice. Lowering the cap below
 * what the month drew stops spending at once; what was drawn stays billed. */
export let setCap = async (
  env: Env,
  req: Request,
  space: Space,
  dollars: number,
) => {
  let person = await buyer(env, req)
  if (!person) return 'Sign in first'
  if (await dirOf(env).role(space, person) != 'owner') {
    return `Only an owner of ${space.slug} may set its cap`
  }
  if (!OVERAGE.includes(space.tier ?? 'free')) {
    return `Use past the plan comes with ${planName('plus')} or ${
      planName('pro')
    }`
  }
  let bad = badCap(dollars)
  if (bad) return bad
  if (dollars > 0) {
    let lent = await plans(env)
    let sub = space.plan?.subscription
    if (!lent.on() || !lent.metered(space.plan?.per ?? 'month')) {
      return `Use past the plan is not billed here yet`
    }
    if (!sub) {
      return `${space.slug}'s plan has no subscription to bill use past ` +
        `it on: subscribe to ${planName(space.tier)} first`
    }
    try {
      let no = await lent.meter(sub)
      if (no) return no
    } catch (e) {
      defect(e, { request: 'set a cap on use past the plan' })
      return "We couldn't set that cap. It's been logged; try again in a minute"
    }
  }
  await stamp(env, {
    entities: [{ entity: { eid: space.eid }, overage: { cap: dollars } }],
  })
  return null
}

/**
 * Tell the provider what each space drew past its plan since it last told
 * it, to bill on the plan's next invoice: whole cents, each telling named by
 * the space and the cents billed before it, so one told twice is billed once
 * however the write after it fares. A space whose telling fails is reported
 * and told again the next hour; the rest go on.
 */
export let bill = async (
  env: Env,
  spaces: (Metered & { eid: string })[],
  now: Date,
) => {
  let owed = spaces.filter((space) => unbilled(space) > 0)
  if (!owed.length) return 0
  let lent = await plans(env)
  if (!lent.on()) return 0
  let dir = dirOf(env)
  let told = 0
  for (let space of owed) {
    let cents = unbilled(space)
    let billed = space.overage!.billed
    try {
      let payer = (await dir.at(space.eid))?.plan?.customer
      if (!payer) {
        throw new Error(`${space.slug} owes use past its plan and has no payer`)
      }
      await lent.usage({
        payer,
        cents,
        key: `overage|${space.eid}|${billed}`,
        at: now.toISOString(),
      })
      await stamp(env, {
        entities: [{
          entity: { eid: space.eid },
          $was: { overage: { billed: token(billed || null) } },
          overage: { billed: billed + cents },
        }],
      })
      told++
    } catch (e) {
      defect(e, { request: 'bill use past the plan', space: space.slug })
    }
  }
  return told
}

// The most GB past a plan's allowance an owner may choose at once: a typo's
// guard, far past what any space holds today.
let MOST_EXTRA = 100_000

/** The GB of photos and files past its plan's allowance its owner lets a
 * space hold, written; an error a person reads where it is refused. Lowering
 * it below what the space holds keeps every file and refuses more. */
export let setFilesExtra = async (
  env: Env,
  req: Request,
  space: Space,
  gb: number,
) => {
  let person = await buyer(env, req)
  if (!person) return 'Sign in first'
  if (await dirOf(env).role(space, person) != 'owner') {
    return `Only an owner of ${space.slug} may choose its storage`
  }
  if (!STORES_MORE.includes(space.tier ?? 'free')) {
    return `More photos and files come with ${planName('plus')} or ${
      planName('pro')
    }`
  }
  if (!(Number.isInteger(gb) && gb >= 0 && gb <= MOST_EXTRA)) {
    return `Choose whole GB, from 0 to ${MOST_EXTRA.toLocaleString('en-US')}`
  }
  await stamp(env, {
    entities: [{ entity: { eid: space.eid }, files_extra: { gb } }],
  })
  return null
}

// ---- a domain ------------------------------------------------------------

/** A domain's checkout, paid once at the price the registry asked for its
 * first year (@yaks/domains), with no markup, opened for the space that
 * orders it. Later years come with the space's paid plan, as its name on
 * the checkout says. Its paid event writes the order (`domainBought`); the address
 * is the caller's to hand on. */
export let domainCheckout = async (
  env: Env,
  space: Space,
  email: string,
  person: string,
  order: Omit<Order, 'space' | 'live'>,
) => {
  let lent = await plans(env)
  if (!lent.on()) throw new Error('payments are not set up here')
  let back = manageAt(space.slug, 'domains', env)
  return await lent.once({
    payer: await payerFor(env, lent, space, email, dirOf(env)),
    name: `${order.name} · first year`,
    cents: order.cents,
    currency: CURRENCY,
    done: `${back}?domain=${encodeURIComponent(order.name)}`,
    cancel: `${back}?q=${encodeURIComponent(order.name)}`,
    reference: space.eid,
    tags: {
      ...tagsOf(env, space),
      person,
      domain: order.name,
      cents: String(order.cents),
      ...order.renews != null ? { renews: String(order.renews) } : {},
    },
  })
}

// Buy a domain for a space: the provider's checkout at the
// registry's price, opened only for the owner of a space whose plan includes
// domains, for a name the registry will register now. Answers the URL, as
// `checkout` does, from a signed-in page only: a tool never opens a checkout
// (C-33033), it sends the person to Domains.
export let buyDomain = async (
  env: Env,
  req: Request,
  space: Space,
  form: FormData,
) => {
  let person = await buyer(env, req)
  if (!person) return json(401, 'unauthorized', 'sign in first')
  let dir = dirOf(env)
  if (await dir.role(space, person) != 'owner') {
    return json(
      403,
      'not_the_owner',
      `only an owner of ${space.slug} may buy its domains`,
    )
  }
  if (!domainsWith(space)) {
    return json(409, 'not_included', `domains come with ${planName('plus')}`)
  }
  let name = String(form.get('domain') ?? '').trim().toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '')
    .replace(/\.$/, '')
  if (!HOST.test(name)) {
    return json(400, 'bad_domain', 'a domain like herbusiness.com')
  }
  if (await dir.hostname(name)) {
    return json(409, 'taken', `${name} is already held on yaks.app`)
  }
  let full = domainsFull(space, others(await dir.hosts(space), name), env)
  if (full) return json(409, 'not_included', full)
  let lent = await plans(env)
  if (!lent.on()) return json(503, 'no_billing', 'domains are not on sale here')
  try {
    let [offer] = (await registryOf(env).check([name])).map(onSale)
    if (!offer?.registrable || offer.cents == null) {
      return json(
        409,
        'not_registrable',
        offer ? offerLine(offer) : `${name} can't be bought here`,
      )
    }
    let quoted = form.get('cents')
    let renewal = form.get('renews')
    if (
      (quoted != null && Number(quoted) != offer.cents) ||
      (renewal != null && Number(renewal) != offer.renews)
    ) {
      return json(
        409,
        'price_changed',
        `${name}'s price changed. Search again to see the latest price.`,
      )
    }
    let email = await dir.emailAt(person) ?? ''
    let url = await domainCheckout(env, space, email, person, {
      name,
      cents: offer.cents,
      renews: offer.renews,
    })
    return Response.json({ url, price: price(offer.cents) })
  } catch (e) {
    if (e instanceof CallError) return json(503, e.code, e.message)
    defect(e, { request: 'buy a domain' })
    return json(
      502,
      'checkout_failed',
      'We couldn’t open checkout for this domain. You haven’t placed an order. Try opening checkout again.',
    )
  }
}

export let renewDomain = async (
  env: Env,
  req: Request,
  space: Space,
  form: FormData,
) => {
  let person = await buyer(env, req)
  if (!person) return json(401, 'unauthorized', 'Sign in first.')
  let dir = dirOf(env)
  if (await dir.role(space, person) != 'owner') {
    return json(
      403,
      'not_the_owner',
      'Only a space owner can pay for its domain renewal.',
    )
  }
  let orders = await dir.domainOrders(space)
  let purchase = orders.find((r) =>
    r.order.name == form.get('renew_domain') && r.registered
  )
  let renewal = purchase?.renewal
  if (!purchase || !renewal) {
    return json(409, 'no_renewal', 'No renewal is due for this domain.')
  }
  let name = purchase.order.name
  let lent = await plans(env)
  if (!lent.on()) {
    return json(503, 'no_billing', 'Checkout is currently unavailable.')
  }
  let status = await registrationOf(env, name)
  if (
    status?.expires_at !== renewal.expires ||
    Date.parse(renewal.expires) <= (env.CLOCK?.now() ?? Date.now())
  ) {
    return json(409, 'no_renewal', 'No renewal is due for this domain.')
  }
  let terms = await choiceOf(env, space, orders)
  let cents = remaining(
    purchase,
    renewal.cents,
    terms.for(purchase, renewal.expires),
    renewal.expires,
  )
  if (
    cents <= 0 || Number(form.get('cents')) != cents ||
    form.get('expires') != renewal.expires
  ) {
    return json(
      409,
      'price_changed',
      'The renewal changed. Review it in Domains.',
    )
  }
  let email = await dir.emailAt(person)
  if (!email) {
    return json(409, 'no_email', 'Add an email address to pay for your domain.')
  }
  let back = manageAt(space.slug, 'domains', env)
  let charged = Math.max(cents, lent.minimum?.(CURRENCY) ?? 0)
  let extra = charged - cents
  let url = await lent.once({
    payer: await payerFor(env, lent, space, email, dir),
    name: `${name} · annual renewal${
      extra ? ` · ${price(extra)} refunded automatically` : ''
    }`,
    cents: charged,
    currency: CURRENCY,
    done: `${back}?renewed=${encodeURIComponent(name)}#${name}`,
    cancel: `${back}#${name}`,
    reference: purchase.eid,
    tags: {
      ...tagsOf(env, space),
      person,
      renewal: purchase.eid,
      expires: renewal.expires,
      cents: String(cents),
      ...extra ? { extra: String(extra) } : {},
    },
  })
  return Response.json({ url })
}

// A refund the provider could not make is a failure.
let checkRefund = (
  heard: Bought,
  refund: { id: string; status: string },
) => {
  if (refund.status == 'failed' || refund.status == 'canceled') {
    throw new Error(
      `Refund ${refund.id} for the domain renewal payment ${heard.checkout} ${refund.status}`,
    )
  }
}

// Checkout providers can impose a minimum for a standalone payment. Settle
// the difference with the same refund key on every delivery, including a
// delivery retried after the renewal receipt committed.
let settleRenewal = async (env: Env, heard: Bought, answer: string) => {
  let extra = Number(heard.tags.extra)
  if (!(extra > 0)) return answer
  checkRefund(
    heard,
    await (await plans(env)).refunded({
      key: `domain-renewal-excess|${heard.checkout}`,
      checkout: heard.checkout,
      cents: extra,
      tags: { renewal: heard.tags.renewal },
    }),
  )
  return answer
}

export let renewalBought = async (env: Env, heard: Bought) => {
  if (elsewhere(heard.tags, apex(env))) return 'elsewhere'
  if (!heard.paid) return 'not paid yet'
  let { space: owner, renewal: eid, expires } = heard.tags
  let dir = dirOf(env)
  let receipt = paidReceipt(heard.checkout)
  if (await dir.renewalPaid(receipt)) {
    return await settleRenewal(env, heard, 'already renewed')
  }
  // Once a payment is going back it stays so, whatever its delivery is told.
  let refused = await dir.renewalRefused(receipt)
  let space = owner ? await dir.at(owner) : null
  let orders = space ? await dir.domainOrders(space) : []
  let purchase = orders.find((r) => r.eid == eid)
  if (
    !refused && heard.live && space && purchase?.renewal?.expires == expires &&
    !purchase.renewal.checkout
  ) {
    let terms = await choiceOf(env, space, orders)
    let price = purchase.renewal.cents
    let due = remaining(purchase, price, terms.for(purchase, expires), expires)
    let status = await registrationOf(env, purchase.order.name)
    if (
      due > 0 && due == Number(heard.tags.cents) &&
      status?.expires_at == expires
    ) {
      try {
        await boughtRenewal(
          dir,
          space,
          purchase,
          expires,
          price - due,
          heard.checkout,
        )
        let owners = await dir.owners(space)
        told(env, owners, (rows) =>
          news.paid(
            `renewal|${heard.checkout}`,
            news.namedOf(rows.get(owners[0])!),
            due,
            `to renew ${purchase.order.name} (${space.slug})`,
          ))
        return await settleRenewal(env, heard, 'renewal paid')
      } catch (error) {
        if (!(error instanceof Stale)) throw error
        if (await dir.renewalPaid(paidReceipt(heard.checkout))) {
          return await settleRenewal(env, heard, 'already renewed')
        }
      }
    }
  }
  if (!refused) {
    try {
      await refuseRenewal(dir, heard.checkout)
    } catch (error) {
      // Another delivery of this payment applied it meanwhile.
      if (!(error instanceof Stale) || !await dir.renewalPaid(receipt)) {
        throw error
      }
      return await settleRenewal(env, heard, 'already renewed')
    }
  }
  let refund = await (await plans(env)).refunded({
    key: `domain-renewal-refund|${heard.checkout}`,
    checkout: heard.checkout,
    tags: { space: owner, renewal: eid },
  })
  // Told before a failed refund throws: the domain is unrenewed either way.
  if (space && heard.live) {
    await renewalRefunded(env, dir, space, eid, heard.checkout)
  }
  checkRefund(heard, refund)
  return 'renewal payment refunded'
}

// A domain's checkout heard: the order written once its money is there, by
// the checkout's own derived eid, so a payment told twice orders once. The
// directory's `register_domain` effect takes it from there.
export let domainBought = async (env: Env, heard: Bought) => {
  let here = apex(env)
  if (elsewhere(heard.tags, here)) return 'elsewhere'
  if (!heard.paid) return 'not paid yet'
  let { domain: name, serves, renews } = heard.tags
  let dir = dirOf(env)
  let space = await whose(dir, { space: heard.tags.space || heard.reference })
  if (!space) {
    if (!heard.live && heard.tags.apex != here) return 'elsewhere'
    defect(new Error(`no space owns the domain bought at ${heard.checkout}`), {
      request: 'a purchase heard',
    })
    return 'unattributed'
  }
  let eid = derivedEid('domain-order|' + heard.checkout)
  try {
    await stamp(env, {
      entities: [ordered(eid, heard.checkout, {
        name,
        space: space.eid,
        ...serves ? { serves } : {},
        ...renews ? { renews: Number(renews) } : {},
        cents: Number(heard.tags.cents) || 0,
        renewalTerms: true,
        live: heard.live,
      })],
    })
  } catch (e) {
    if (e instanceof Stale && e.eid == eid) return 'already ordered'
    throw e
  }
  let owners = await dir.owners(space)
  told(env, owners, (rows) =>
    news.paid(
      `domain|${heard.checkout}`,
      news.namedOf(rows.get(owners[0])!),
      Number(heard.tags.cents) || 0,
      `for ${name} (${space.slug})`,
    ))
  return `${space.slug} bought ${name}`
}

// Manage what is already paid for: the provider's own portal, where a person
// cancels, changes their card and reads their invoices. A portal the provider
// refuses to open is filed and said rather than swallowed.
export let portal = async (env: Env, req: Request, at?: Space) => {
  let person = await buyer(env, req)
  if (!person) return json(401, 'unauthorized', 'sign in first')
  let lent = await plans(env)
  if (!lent.on()) {
    return json(503, 'no_billing', 'the paid tier is not switched on here')
  }
  let dir = dirOf(env)
  // Looking at billing makes nobody a space.
  let space = at ?? await dir.owned(person)
  if (!space) {
    return json(
      404,
      'nothing_to_manage',
      'This account has never paid for anything',
    )
  }
  if (await dir.role(space, person) != 'owner') {
    return json(
      403,
      'not_the_owner',
      `only an owner of ${space.slug} may manage it`,
    )
  }
  let customer = space.plan?.customer
  if (!customer) {
    return json(
      404,
      'nothing_to_manage',
      `${space.slug} has never paid for anything`,
    )
  }
  try {
    let url = await lent.portal(
      customer,
      planSettings(space.slug, env),
    )
    return Response.json({ url })
  } catch (e) {
    defect(e, { request: 'POST /api/billing/portal' })
    return json(
      502,
      'portal_failed',
      'The payment provider didn’t open your billing page. Your plan and payment settings are unchanged. Try again.',
    )
  }
}

// ---- a subscription changed ---------------------------------------------

/** The payer's name belongs to the person who opened this checkout. */
export let namedPayer = async (env: Env, heard: Changed | Bought) => {
  let { payerName, tags } = heard
  if (!payerName || !tags.person || elsewhere(tags, apex(env))) return
  await keepName(meta(env), tags.person, payerName.name, 'stripe', {
    email: payerName.email,
  })
}

// One verified event, applied. Answers what it did, which is what the door
// says back — the provider ignores the body, and a person reading the logs
// does not.
export let apply = async (env: Env, heard: Changed) => {
  let lent = await plans(env)
  // Another deployment's purchase is its business, not a fault of ours, and it
  // is let go before a read that our key may not even be able to answer.
  let here = apex(env)
  if (elsewhere(heard.tags, here)) return 'elsewhere'
  // A checkout says where the person who paid is billed: their home, as
  // that address puts it. The plan never waits on it.
  if (heard.billed && heard.tags.person) {
    let { billedTo } = await import('./located.ts')
    await billedTo(env, heard.tags.person, heard.billed).catch((e) =>
      defect(e, { request: 'a billing address heard' })
    )
  }
  let sub = await heard.subscription()
  if (sub === undefined) return 'nothing to do'
  // Every subscription bought through this deployment is made with its own
  // key, so one in the sandbox that key cannot see was made elsewhere (by
  // hand, or by another deployment) and is not ours. With live money only
  // this deployment holds the key, and it is a fault.
  if (sub === null) {
    if (!heard.live) return 'elsewhere'
    throw new Error('a live event names a subscription the provider lacks')
  }
  if (elsewhere(sub.tags, here)) return 'elsewhere'
  let next = planOf(sub, heard.at, lent.standing)
  let dir = dirOf(env)
  let space = await whose(dir, {
    space: sub.tags.space || heard.reference || heard.tags.space,
    customer: next.customer,
  })
  if (!space) {
    if (!lost(sub, heard.live, here)) return 'elsewhere'
    // Money changed hands and we cannot say whose it was. Nothing to retry —
    // a second delivery finds the same nothing — so it is filed where the
    // owner reads it and the door answers 200 rather than making the provider
    // repeat an unanswerable question for three days.
    defect(
      new Error(
        `no space owns subscription ${next.subscription} ` +
          `(customer ${next.customer})`,
      ),
      { request: 'a subscription heard' },
    )
    return 'unattributed'
  }
  let did = heard.payment?.kind == 'refunded'
    ? 'plan payment refunded'
    : await updatePlan(env, dir, space, next, lent)
  // An older invoice is still news. Apply entitlement first so a failed
  // notice lookup can retry independently of the plan change.
  if (heard.payment) {
    let payment = await heard.payment.read()
    let tier = payment.tier == 'plus' || payment.tier == 'pro'
      ? payment.tier
      : sub.tier == 'plus' || sub.tier == 'pro'
      ? sub.tier
      : next.tier
    let owners = await dir.owners(space)
    if (paid(tier)) {
      told(env, owners, (rows) =>
        news.planPaid(
          space.slug,
          news.namedOf(rows.get(owners[0])!),
          tier,
          sub.per,
          payment,
        ))
    }
  }
  return did
}

let updatePlan = async (
  env: Env,
  dir: Dir,
  space: Space,
  next: Plan,
  lent: Plans,
) => {
  if (stale(space.plan, next, lent.standing)) return 'stale'
  // A different subscription's snapshot may itself be old. Read its current
  // standing before replacing the subscription this space already knows.
  if (
    space.plan?.subscription && space.plan.subscription != next.subscription &&
    lent.on()
  ) {
    let current = await lent.subscription(next.subscription)
    if (!current) return 'stale'
    next = planOf(current, next.at, lent.standing)
  }
  let others = space.plan?.subscription == next.subscription &&
      strength(next, lent.standing) < strength(space.plan, lent.standing) &&
      lent.on()
    ? (await lent.subscriptions(next.customer)).filter((other) =>
      other.id != next.subscription && holds(lent.standing(other.status)) &&
      (!other.tags.space || other.tags.space == space.eid) &&
      !elsewhere(other.tags, apex(env))
    )
    : []
  return await follow(
    env,
    dir,
    space,
    next,
    lent.standing,
    others.map((other) => planOf(other, next.at, lent.standing)),
  )
}

// A space's plan moved to the row one subscription derives, unless that row
// is stale, writing only what moved: the end of every event heard, and of an
// invoiced plan made here.
let follow = async (
  env: Env,
  dir: Dir,
  space: Space,
  next: Plan,
  stands: Stands,
  others: Plan[] = [],
) => {
  if (stale(space.plan, next, stands)) return 'stale'
  for (let other of others) {
    if (strength(other, stands) > strength(next, stands)) next = other
  }
  if (
    !next.per && next.subscription != space.plan?.subscription &&
    space.plan?.per
  ) {
    next = { ...next, per: null }
  }
  let changed = moved(space.plan, next)
  if (!Object.keys(changed).length) return 'unchanged'
  await dir.stamp({
    entities: [{ entity: { eid: space.eid }, plan: changed }],
  })
  let owners = await dir.owners(space)
  told(
    env,
    owners,
    (rows) =>
      news.planStopped(
        space,
        news.namedOf(rows.get(owners[0])!),
        space.plan,
        next,
      ),
  )
  // Counted with no request, for the space's owners: the provider's delivery
  // says nothing of the person who paid.
  if (bought(space.plan, next)) {
    step(env, 'paid', undefined, {
      who: await Promise.all(owners.map((p) => dir.emailAt(p))),
    })
  }
  if (paid(next.tier)) {
    await granted(env, dir, space, {
      subscribed: bought(space.plan, next),
      pro: next.tier == 'pro',
    })
  }
  return `${space.slug} is ${next.tier}`
}

// The building credit a plan gives (directory.ts `granting`): the Plus
// plan's to a space subscribing during its trial, or the Pro plan's once per
// space, paid (here) or comped (comp.ts), and a trial's subscription marked,
// which the funnel counts as the trial bought (D-476). A delivery that lost
// the race to another finds its guard moved and gives nothing.
export let granted = async (
  env: Env,
  dir: Dir,
  space: Space,
  on: { subscribed: boolean; pro: boolean },
) => {
  let grant = await dir.granting(space, on)
  if (!grant.length) return
  try {
    await stamp(env, { entities: grant })
  } catch (e) {
    if (!(e instanceof Stale)) throw e
    return
  }
  if (
    grant.some((b) => (b.plan_trial as { subscribed?: string })?.subscribed)
  ) {
    step(env, 'trial_converted', undefined, {
      who: await Promise.all(
        (await dir.owners(space)).map((p) => dir.emailAt(p)),
      ),
    })
  }
}

export let fetch = (req: Request, env: Env): Promise<Response> => {
  let path = new URL(req.url).pathname
  if (req.method != 'POST') {
    return Promise.resolve(
      json(405, 'method_not_allowed', 'post to this door'),
    )
  }
  if (path == '/api/billing/checkout') {
    return req.formData().catch(() => null).then((form) =>
      checkout(env, req, undefined, wanted(form))
    )
  }
  if (path == '/api/billing/portal') return portal(env, req)
  return Promise.resolve(json(404, 'not_found', 'no door here'))
}
