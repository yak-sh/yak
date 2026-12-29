// The paid tiers (D-32751, T-33125; the Pro plan, D-134567): what a
// space pays, its two doors — checkout and the customer portal — and what a
// subscription changing, as the payment provider heard it at its webhook door
// (payment-doors.ts), does to a space's plan. The provider is the plans
// its host lends (./billing-host.ts, @yaks/host/payments): it mints a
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
  Subscription,
  Tags,
} from '@yaks/host/payments'
import { invoiceKey, invoicing, requestInvoice } from './plan-invoice.ts'
import { planSettings } from '@yaks/platform/routes'
import type { Want } from './billing.ts'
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
} from './billing.ts'
import type { Billing } from './billing-host.ts'
import type { BillingDirectory as Dir } from './billing-host.ts'
import type { Plan, Space } from '@yaks/platform/directory-types'
import { paid, planName, STORES_MORE } from '@yaks/platform/plans'
import { apex, type Host } from '@yaks/platform/host'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { type Metered, OVERAGE, unbilled } from './meter.ts'
import { defect } from '@yaks/workerd/defects'
import * as news from '@yaks/mail/owner-news'
import { planPaid, planStopped } from './plan-news.ts'
import { countedPayment, livePlanPayment } from './counted-payment.ts'

// The space a subscription is about. The subscription's own tags are the
// answer we put there at checkout, so they are the one that always works; the
// payer is the fallback for a subscription minted any other way, and it
// works because a space keeps one payer for its whole life.
export let whose = async (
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
export let tagsOf = (host: Host, space: Space): Tags => ({
  space: space.eid,
  slug: space.slug,
  apex: apex(host),
})

// ---- the doors -----------------------------------------------------------

export let json = (status: number, code: string, message: string): Response =>
  Response.json({ error: { code, message } }, { status })

// The payer this space pays as, minted the first time it needs one and kept
// forever after — so a person who opens checkout twice does not leave two
// payers behind, and every later event about them finds the space by
// `plan.customer` even when its tags do not survive.
export let payerFor = async (
  host: Billing,
  lent: Plans,
  space: Space,
  email: string,
  dir: Dir,
): Promise<string> => {
  if (space.plan?.customer) return space.plan.customer
  let customer = await lent.payer({
    key: `payer|${space.eid}`,
    email,
    name: space.title,
    tags: tagsOf(host, space),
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

// Start a subscription. Answers the URL to send the person to, and nothing
// else: this door is reachable from a signed-in page only, never from a tool.
export let checkout = async (
  host: Billing,
  req: Request,
  at?: Space,
  want: Want = { tier: 'plus', per: 'month' },
): Promise<Response> => {
  let person = await host.buyer(req)
  if (!person) return json(401, 'unauthorized', 'sign in first')
  let lent = await host.plans()
  if (!lent.offers(want.tier, want.per)) {
    return json(
      503,
      'no_billing',
      `${planName(want.tier)} is not on sale here${
        want.per == 'year' ? ' by the year' : ''
      }`,
    )
  }
  let dir = host.directory()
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
      payer: await payerFor(host, lent, space, email, dir),
      tier: want.tier,
      per: want.per,
      done: `${planSettings(space.slug, host)}?paid=1`,
      cancel: `${planSettings(space.slug, host)}?paid=0`,
      reference: space.eid,
      // Whose checkout it is, so the billing address it asks for is
      // theirs (located.ts `billedTo`).
      tags: { ...tagsOf(host, space), person },
      trial: free,
    })
    host.step('checkout', req, { who: email })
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

export let invoice = async (
  host: Billing,
  req: Request,
  space: Space,
  to: To,
): Promise<string | null> => {
  let person = await host.buyer(req)
  if (!person) return 'Sign in first'
  let lent = await host.plans()
  if (!lent.offers(INVOICED.tier, INVOICED.per)) {
    return `${planName(INVOICED.tier)} is not on sale here by the year`
  }
  let dir = host.directory()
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
  host.step('checkout', req, { who: email })
  return null
}

/** The invoiced-plan purchase shared by the Billing page and admin. */
export let invoicePlan = async (
  host: Billing,
  dir: Dir,
  space: Space,
  lent: Plans,
  to: To,
  email: string,
  addOn?: RecurringAddOn,
): Promise<Subscription> => {
  let key = invoiceKey(space)
  let payer = await payerFor(host, lent, space, email, dir)
  let previous = addOn &&
    (await lent.subscriptions(payer)).find((sub) =>
      sub.tags.support_contract == addOn.key &&
      lent.standing(sub.status) != 'ended'
    )
  let made = previous
    ? {
      subscription: previous,
      at: new Date(host.CLOCK?.now() ?? Date.now()).toISOString(),
    }
    : await lent.invoice({
      payer,
      ...INVOICED,
      to,
      due: DUE,
      key,
      tags: {
        ...tagsOf(host, space),
        ...addOn ? { support_contract: addOn.key } : {},
      },
      trial: freeThrough(space),
      addOn,
    })
  await follow(
    host,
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
  host: Billing,
  req: Request,
  space: Space,
  dollars: number,
): Promise<string | null> => {
  let person = await host.buyer(req)
  if (!person) return 'Sign in first'
  if (await host.directory().role(space, person) != 'owner') {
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
    let lent = await host.plans()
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
  await host.stamp({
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
  host: Billing,
  spaces: (Metered & { eid: string })[],
  now: Date,
): Promise<number> => {
  let owed = spaces.filter((space) => unbilled(space) > 0)
  if (!owed.length) return 0
  let lent = await host.plans()
  if (!lent.on()) return 0
  let dir = host.directory()
  let told = 0
  for (let space of owed) {
    let cents = unbilled(space)
    let billed = space.overage!.billed
    try {
      let payer = (await dir.at(space.eid))?.plan?.customer
      if (!payer) {
        throw new Error(
          `${space.slug} owes use past its plan and has no payer`,
        )
      }
      await lent.usage({
        payer,
        cents,
        key: `overage|${space.eid}|${billed}`,
        at: now.toISOString(),
      })
      await host.stamp({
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
  host: Billing,
  req: Request,
  space: Space,
  gb: number,
): Promise<string | null> => {
  let person = await host.buyer(req)
  if (!person) return 'Sign in first'
  if (await host.directory().role(space, person) != 'owner') {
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
  await host.stamp({
    entities: [{ entity: { eid: space.eid }, files_extra: { gb } }],
  })
  return null
}

// Manage what is already paid for: the provider's own portal, where a person
// cancels, changes their card and reads their invoices. A portal the provider
// refuses to open is filed and said rather than swallowed.
export let portal = async (
  host: Billing,
  req: Request,
  at?: Space,
): Promise<Response> => {
  let person = await host.buyer(req)
  if (!person) return json(401, 'unauthorized', 'sign in first')
  let lent = await host.plans()
  if (!lent.on()) {
    return json(503, 'no_billing', 'the paid tier is not switched on here')
  }
  let dir = host.directory()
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
      planSettings(space.slug, host),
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
export let namedPayer = async (host: Billing, heard: Changed | Bought) => {
  let { payerName, tags } = heard
  if (!payerName || !tags.person || elsewhere(tags, apex(host))) return
  await host.named(tags.person, payerName)
}

// One verified event, applied. Answers what it did, which is what the door
// says back — the provider ignores the body, and a person reading the logs
// does not.
export let apply = async (host: Billing, heard: Changed): Promise<string> => {
  let lent = await host.plans()
  // Another deployment's purchase is its business, not a fault of ours, and it
  // is let go before a read that our key may not even be able to answer.
  let here = apex(host)
  if (elsewhere(heard.tags, here)) return 'elsewhere'
  // A checkout says where the person who paid is billed: their home, as
  // that address puts it. The plan never waits on it.
  if (heard.billed && heard.tags.person) {
    await host.billedAt(heard.tags.person, heard.billed).catch((e) =>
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
  let dir = host.directory()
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
    : await updatePlan(host, dir, space, next, lent)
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
    if (livePlanPayment(heard, payment)) {
      await countedPayment(
        host,
        dir,
        owners,
        payment.at ?? heard.at,
        sub.tags.person,
      )
    }
    if (paid(tier)) {
      host.told(owners, (rows) =>
        planPaid(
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
  host: Billing,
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
      !elsewhere(other.tags, apex(host))
    )
    : []
  return await follow(
    host,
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
  host: Billing,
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
  host.told(owners, (rows) =>
    planStopped(
      space,
      news.namedOf(rows.get(owners[0])!),
      space.plan,
      next,
    ))
  // Counted with no request, for the space's owners: the provider's delivery
  // says nothing of the person who paid.
  if (bought(space.plan, next)) {
    host.step('paid', undefined, {
      who: await Promise.all(owners.map((p) => dir.emailAt(p))),
    })
  }
  if (paid(next.tier)) {
    await granted(host, dir, space, {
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
  host: Billing,
  dir: Dir,
  space: Space,
  on: { subscribed: boolean; pro: boolean },
) => {
  let grant = await dir.granting(space, on)
  if (!grant.length) return
  try {
    await host.stamp({ entities: grant })
  } catch (e) {
    if (!(e instanceof Stale)) throw e
    return
  }
  if (
    grant.some((b) => (b.plan_trial as { subscribed?: string })?.subscribed)
  ) {
    host.step('trial_converted', undefined, {
      who: await Promise.all(
        (await dir.owners(space)).map((p) => dir.emailAt(p)),
      ),
    })
  }
}

export let billingDoor = (req: Request, host: Billing): Promise<Response> => {
  let path = new URL(req.url).pathname
  if (req.method != 'POST') {
    return Promise.resolve(
      json(405, 'method_not_allowed', 'post to this door'),
    )
  }
  if (path == '/api/billing/checkout') {
    return req.formData().catch(() => null).then((form) =>
      checkout(host, req, undefined, wanted(form))
    )
  }
  if (path == '/api/billing/portal') return portal(host, req)
  return Promise.resolve(json(404, 'not_found', 'no door here'))
}
