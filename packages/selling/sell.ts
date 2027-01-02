// Selling through yaks.app (T-34523): a space connects an account of its own
// at the payment provider config.ts `payments` names, and its apps take money
// on it, with the platform taking a fee on the way past. The provider's wire
// is its own (@yaks/host/payments `Shops`); what is decided here is the
// platform's: who may sell, the fee, the cart priced
// against the app's own rows, and the order written into the app's store with
// the buyer's receipt.
//
// The seller is the merchant: the charge is on their books, the provider's
// processing fee comes out of their money, the customer's statement says their
// name, and a refund or a dispute is theirs to answer and theirs to pay. We are
// not in the middle of it. What we do is open checkouts on their account with
// our own key and name the fee the provider moves to us out of the same
// payment.
//
// So the platform holds three facts about a seller and no more (vocab.ts
// `seller` on the space row, `via` naming the provider): the account's id,
// whether the provider says it may take payments, and whether they finished
// the provider's form. Their bank details, their balance, their payouts and
// their disputes live at the provider, where they belong, and the seller reads
// them in its own dashboard. A platform that copied them would be a platform
// holding money data it does not need and cannot keep current.
//
// The house is the exception (T-2983): a space the platform's owner marks
// (`house`) sells on the platform's own account, because the platform is the
// merchant for it already. Its checkouts name no account and take no fee, and
// the provider's word on its sales arrives at the platform's own door naming
// no account, so its tags say which space it was, and only a space marked as
// the house is believed.
//
// This is a different relationship from plan-billing.ts, which is the
// platform's own plan: there the provider sells to us and we are the customer. Nothing crosses
// between them: what the provider hears about a seller's account reaches
// `apply` here, and only what it hears about our own subscriptions reaches
// plan-billing.ts (payment-doors.ts).
//
// Nothing here may fail quietly, the same rule plan-billing.ts keeps: a break
// is an exception entity in the meta store, and a refusal is a sentence the person
// reads.
import type { Actor, Bundle } from '@yaks/graph'
import type { Clock } from '@yaks/fp'
import type { Meta } from '@yaks/store/meta'
import type { Happened } from '@yaks/platform/directory-types'
import { instrumentEid } from '@yaks/platform/instrument'
import { line } from '@yaks/query'
import { sha256 } from '@yaks/graph/sha256'
import { derivedEid } from '@yaks/graph/identity'
import { arrived, unpacked as arrival } from '@yaks/visits/arrival'
import type {
  Line,
  Paid,
  Payment,
  Sale,
  Seller as Shop,
  Settled,
  Shopped,
  Shops,
  Term,
} from '@yaks/host/payments'
import type { App, Role, Seller, Space } from '@yaks/platform/directory-types'
import { paid } from '@yaks/platform/plans'
import { confirmFundraiser, fundraiserCheckout } from './fundraising-orders.ts'
import { receipt as fundraiserReceipt } from './fundraising.ts'
import { signDonation, verifiedDonation } from './donation-loans.ts'
import {
  bankFailure,
  charge,
  type Fund,
  fundOf,
  giftOutcome,
  receipt as giftReceipt,
  statement,
} from './giving.ts'
import { opened, seal } from '@yaks/platform/seal'
import { type Door, MANAGE, manageAt } from '@yaks/platform/routes'
import { telling } from '@yaks/platform/cookie'
import { type Host, url as hostUrl } from '@yaks/platform/host'
import { refuse } from '@yaks/tools/arguments'
import { caught, defect, refused, refusing } from '@yaks/workerd/defects'
import {
  checkedQuote,
  checkoutQuote,
  frozenCheckout,
  issueQuote,
  quotedLetter,
  quotedOrder,
  readQuote,
} from './service-quotes.ts'
import { type Item, type Per, type Quote, unpacked } from '@yaks/host/payments'
import { fee, rate } from './fee.ts'
import {
  donationAccount,
  type DonationTarget,
  fundPayment,
  openCheckout,
  type Paying,
  type PaymentDirectory,
  sellerWallets,
} from './payments.ts'
import { priced, type Product, syncTerm } from './sales.ts'
import { boughtCopy, paidTwice, type Purchases, renew } from './purchases.ts'
import * as news from '@yaks/mail/owner-news'
import { Stale } from '@yaks/graph/errors'
import { protectedSale } from './sale-private.ts'
import {
  recordRefund,
  type RefundAsk,
  requestRefund,
} from './service-refunds.ts'

// ---- the fee ---------------------------------------------------------------

// A fee is at most the whole sale.
type SellerWho = {
  person: string | null
  role: Role | null
  actor?: string
  via?: string
}
type Directory =
  & Purchases
  & Pick<PaymentDirectory, 'hosts' | 'read' | 'stamp'>
  & {
    at: (eid: string) => Promise<Space | null>
    space: (slug: string) => Promise<Space | null>
    platform: () => Promise<Space | null>
    seller: (via: string, account: string) => Promise<Space | null>
    role: (space: Pick<Space, 'eid'>, person: string) => Promise<Role | null>
    owners: (space: Space) => Promise<string[]>
    app: (space: Space, slug: string) => Promise<App | null>
    appId: (name: string, space?: Space) => Promise<App | null>
    appAt: (eid: string) => Promise<{ space: Space; app: App } | null>
  }
type Order = {
  session: string
  intent: string
  account: string
  items: string
  total_cents: number
  fee_cents: number
  email: string
  status: string
  subscription?: string
  payer?: string
}
/** Host capabilities used by seller and checkout operations. */
export type Selling = Omit<Paying, 'directory'> & {
  SESSION_SECRET?: string
  CLOCK?: Pick<Clock, 'now'>
  directory: () => Directory
  store: (space: Space, app: App) => Meta
  stamp: (
    patch: { entities: Bundle[] },
    opts?: { actor?: Actor },
  ) => Promise<Bundle[]>
  hold: (kind: string, state: string, value: unknown) => Promise<void>
  take: <T>(kind: string, state: string | null) => Promise<T | null>
  whoIs: (
    req: Request,
    role: (person: string) => Promise<Role | null>,
    space: string,
  ) => Promise<SellerWho>
  adminWho: (
    req: Request,
    role: (person: string) => Promise<Role | null>,
  ) => Promise<SellerWho>
  appUrl: (space: Space, app: App) => string
  copy: (
    space: Space,
    app: App,
  ) => Promise<Parameters<typeof fundraiserReceipt>[2]>
  moved: <T extends Record<string, unknown>>(
    now: T | null,
    next: T,
  ) => Record<string, unknown>
  recordEvent: (space: string, telling: Happened) => Promise<void>
  told: (
    people: string[],
    of: (
      rows: Map<string, news.Row>,
    ) => news.News | null | Promise<news.News | null>,
    whom?: string,
  ) => unknown
}

let MOST = 10_000

/** A space's configured fee, or the platform default. A zero overrides the
 * default. The platform itself takes nothing when its rate is unset. */
export let feeOf = async (
  dir: Pick<Directory, 'platform'>,
  space?: Pick<Space, 'fee'>,
): Promise<number> => space?.fee ?? (await dir.platform())?.fee ?? 0

/** The platform's cut, read through the kernel's own directory: a caller's
 * view may not reach the platform's row (an Operator's reads only its
 * person's spaces, where `feeOf` finds none and answers 0). */
export let platformFee = (
  env: Selling,
  space?: Pick<Space, 'fee'>,
): Promise<number> => feeOf(dirOf(env), space)

/**
 * The rate as the pricing page says it. The page is a file — hand-written,
 * crawled, served straight off the assets binding — so the live rate is
 * spliced into one marked element on the way out, the way the home page's
 * showcase is (@yaks/gallery/home-examples `made`). The number in the file stays the fallback,
 * which is what a crawler reading the repo sees and what serves if the
 * directory will not answer. The element may carry more attributes than its
 * class, as the slot of the sentence it sits in (@yaks/site/copy).
 */
export let quoted = (file: string, bps: number): string => {
  return file.replace(
    /(<span\b[^>]*\sclass="Fee"[^>]*>)[^<]*(<\/span>)/,
    (_, open, close) => open + rate(bps) + close,
  )
}

// ---- the connected account -------------------------------------------------

/** Where onboarding hands somebody back: the space's own page, both ways.
 *
 * Onboarding hands them back here when they finish and when its link is
 * spent, which is single-use and expires in minutes, and the space page's
 * "Start selling" button asks for a fresh one.
 *
 * It is also the right place to land: the page reads `seller` off the space
 * and says not connected, finishing setup, or ready. A landing page of its own
 * would have to say the same three things and could only say them less
 * currently, since the provider returns the browser the moment the form is
 * submitted, which is before its event saying so has necessarily arrived. */
export let backTo = (space: Space, env: Host = {}): string =>
  manageAt(space.slug, 'selling', env)

// ---- what the platform writes down about a seller ---------------------------

/** The `seller` row a provider's word on an account makes, naming the
 * provider (`Selling.via`). Every writer here ends at this, an account
 * just opened or an event about one, so there is one derivation of the row
 * and no state machine. */
export let sellerOf = (shop: Shop, via: string): Seller => ({ via, ...shop })

/** Where a space stands with selling, as one word — what the page, the tool and
 * the checkout door's refusal all read.
 *
 * `ready` is `ready` and nothing else. Not `submitted`: a seller can finish
 * the form and still be held while the provider verifies them, and taking somebody's
 * customer's money in that window is a payment that fails at the till. */
export let selling = (space: Space): 'none' | 'setup' | 'ready' =>
  !space.seller?.account && !space.seller?.house
    ? 'none'
    : space.seller.ready
    ? 'ready'
    : 'setup'

// New payments require a paid plan. Existing orders and the provider's events
// still settle after a downgrade, and the seller can always disconnect their
// account.
export let refusedSell = (space: Space, env: Host = {}): string | null =>
  paid(space.tier)
    ? null
    : `Taking payments requires a paid plan, the Plus plan or the Pro plan. Compare plans: ${
      hostUrl(env, '/pricing')
    }`

// ---- connecting ------------------------------------------------------------

let dirOf = (env: Selling) => env.directory()
let asApp = (env: Selling, space: Space, app: App): Meta =>
  env.store(space, app)
let shops = async (env: Selling): Promise<Shops> => (await env.payments()).shops

/** The space's `seller` row, written whole through the kernel's own door —
 * every property of it is server-owned (vocab.ts), so this is the only
 * writer. */
let wrote = (env: Selling, space: Space, seller: Seller | null) =>
  env.stamp({ entities: [{ entity: { eid: space.eid }, seller }] })

/**
 * Connect this space to an account at the provider, and answer the link that
 * finishes it.
 *
 * The account is minted once and kept: a space that starts onboarding, wanders
 * off and comes back a week later gets a new link onto the same account, never
 * a second account — two accounts for one space would be a merchant whose
 * money is split across books nobody can add up. So the id is written the
 * moment the provider answers with it, before the link is asked for, and the
 * second call finds it. Its tags carry the space, so an account read in the
 * provider's dashboard says whose it is.
 *
 * The link is minted fresh every time, because it is single-use and expires.
 */
export let connect = async (
  env: Selling,
  space: Space,
  email: string,
): Promise<{ account: string; url: string }> => {
  let no = refusedSell(space, env)
  if (no) throw refuse('limit', no)
  let lent = await shops(env)
  let id = space.seller?.account
  if (!id) {
    space.seller = sellerOf(
      await lent.open({
        email,
        tags: { space: space.eid, slug: space.slug },
      }),
      env.via,
    )
    id = space.seller.account
    await wrote(env, space, space.seller)
  }
  return { account: id, url: await lent.onboarding(id, backTo(space, env)) }
}

// ---- connecting an account they already have -------------------------------
//
// Somebody who already sells through an account at the provider would rather
// keep it than open a second one: their customers, payouts and history are
// there. "Start selling" opens a new account by default, and offers this
// beside it: the provider's own page, where they sign in and allow yaks.app
// to charge on their account, then hand them back here. The account is still
// theirs and the platform holds the same three facts about it; their apps
// sell through it exactly as through a new one, at the same fee.

/** Where the provider hands a seller back after connecting an account they
 * already have: one address at the apex, the one listed in the provider's
 * settings, whichever space it was begun from. */
export let CALLBACK: string = '/selling/callback'

// The kind of attempt it waits as (attempts.ts), and what it waits with: the
// space and the owner who began it.
let ATTEMPT = 'sell'
type Linking = { space: string; person: string }

/** Whether this space can connect an account its owner already has: the
 * provider can connect one here, and the space has no account that is
 * already taking payments, which a second would split the books of. */
export let linkable = async (env: Selling, space: Space): Promise<boolean> =>
  selling(space) != 'ready' &&
  !!(await shops(env)).authorize('', hostUrl(env, CALLBACK))

/** The address of the provider's page where this space's owner connects an
 * account they already have, the attempt held until it hands them back. */
export let linking = async (
  env: Selling,
  space: Space,
  person: string,
): Promise<string> => {
  let no = refusedSell(space, env)
  if (no) throw refuse('limit', no)
  if (selling(space) == 'ready') {
    throw refuse('conflict', `${space.slug} is already taking payments`)
  }
  let state = stateOf(space)
  let to = (await shops(env)).authorize(state, hostUrl(env, CALLBACK))
  if (!to) throw refuse('unavailable', 'connecting an account is not set up')
  await env.hold(ATTEMPT, state, { space: space.slug, person } as Linking)
  return to
}

/// stateOf({ slug: 'ada' }).startsWith('ada.') -> true
/** The `state` an attempt waits under: random, after the slug of the space it
 * was begun from. Only the vault's copy is believed; the slug only says which
 * Selling page to bring back a return whose attempt is spent or stale. */
export let stateOf = (space: Pick<Space, 'slug'>): string =>
  `${space.slug}.${crypto.randomUUID()}`

// Why an account a seller connected cannot sell for this space, in a sentence
// they read; null when it can.
let refusedLink = async (env: Selling, space: Space, account: string) => {
  let other = await dirOf(env).seller(env.via, account)
  return other && other.eid != space.eid
    ? 'that account already sells for another space'
    : selling(space) == 'ready' && space.seller?.account != account
    ? `${space.slug} is already taking payments through another account`
    : refusedSell(space, env)
}

/**
 * The provider handing a seller back after they connected an account they
 * already have (apex.ts routes {@link CALLBACK} here). The attempt its `state`
 * names must have been begun by the person signed in where it lands, who
 * still owns its space. The account it connected becomes the space's seller,
 * replacing one opened here that never finished setup, and they are brought
 * back to the selling page told how it went.
 */
export let callback: Door<Selling> = async ({ env, req, path, space }) => {
  if (space != null || path != CALLBACK) return null
  let q = new URL(req.url).searchParams
  let state = q.get('state')
  let held = await env.take<Linking>(ATTEMPT, state)
  let dir = dirOf(env)
  let at = held && await dir.space(held.space)
  let who = at && await env.whoIs(req, (p) => dir.role(at, p), at.eid)
  let { name } = await env.payments()
  let told = (say: string, no = true, page?: string) =>
    telling(
      new Response(null, {
        status: 303,
        headers: {
          location: page ?? (at ? backTo(at, env) : hostUrl(env, MANAGE)),
        },
      }),
      { say, no },
      MANAGE,
    )
  // A return whose attempt is spent or stale — reloaded, opened again from
  // the browser's history, or kept past a deploy — is the person's own step,
  // not a failure: they are brought back to the Selling page it was begun
  // from, where pressing Connect it again begins a fresh one.
  if (!held) {
    let slug = state?.split('.')[0]
    let from = slug ? await dir.space(slug) : null
    return told(
      `That return from ${name} was already used or has expired. ` +
        `Press “Connect it” to start again.`,
      true,
      from ? backTo(from, env) : undefined,
    )
  }
  // Turning the provider down is the person's choice, not a failure.
  if (q.get('error') == 'access_denied') {
    return told(`${name} was not connected.`)
  }
  let why = !at
    ? 'its space is gone'
    : who?.person != held.person
    ? 'someone else is signed in where it came back'
    : who.role != 'owner'
    ? 'the person who began it does not own its space'
    : !q.get('code')
    ? `${name} sent no code: ${q.get('error') ?? 'nothing said'}`
    : null
  if (why || !at) {
    caught(new Error(`Connecting an account came back unfinished: ${why}.`), {
      request: `GET ${CALLBACK}`,
      space: held.space,
    })
    return told(`${name} was not connected. Try again.`)
  }
  try {
    let shop = await (await shops(env)).authorized(q.get('code')!)
    let no = await refusedLink(env, at, shop.account)
    if (no) return told(`${name} was not connected: ${no}.`)
    let seller = sellerOf(shop, env.via)
    await wrote(env, at, seller)
    await sellerWallets(env, { ...at, seller })
    return told(
      shop.ready
        ? `Your ${name} account is connected.`
        : `Your ${name} account is connected. Finish its setup at ${name} to take payments.`,
      false,
    )
  } catch (e) {
    caught(e, { request: `GET ${CALLBACK}`, space: at.slug })
    return told(`we couldn't connect your ${name} account — try again`)
  }
}

/**
 * Stop selling: the platform forgets the account, and the provider keeps it.
 *
 * Deliberately not a delete. The account is the merchant's own — their money,
 * their payouts, their records of every sale they have made, and the
 * provider's own rules about what may be closed and when. Ours to forget,
 * never ours to destroy. What this does is take the row off the space, so no
 * app here can create another charge on it; the seller's dashboard, balance
 * and history are exactly where they were, and connecting again is one call.
 */
export let disconnect = (env: Selling, space: Space): Promise<Bundle[]> =>
  wrote(env, space, null)

// ---- the checkout door -----------------------------------------------------
//
// `POST /<app>/api/pay/checkout` (apps.ts): a cart in, a hosted checkout's
// address out. The whole reason it is the platform's door and not something an
// app writes is that it is the only place the platform key is spent — an app
// holds no payment key, writes no worker, and cannot charge anybody a penny it
// did not ask for.
//
// Nothing about money comes off the wire. The caller names a product and how
// many; the price is read off that product's own row in the app's store. A page
// that posted a price would be a page a buyer can edit with the developer
// tools, and the first person to try it would buy a shirt for a cent.

/** One line of a cart, as a page or a worker posts it. `options` is a variant
 * the seller offers — a size, a colour — appended to the name the buyer reads
 * on the checkout page, and kept on the order so the seller knows what to put in
 * the box. */
/** The cart, read off a request body. Throws the sentence the caller reads:
 * this is the door a guest reaches, so a refusal has to say what to fix. */
export let cart = (body: unknown): Item[] => {
  let items = (body as { items?: unknown })?.items
  if (!Array.isArray(items) || !items.length) {
    throw refuse(
      'arguments',
      'items: a list of {product, qty} to sell, and not empty',
    )
  }
  return items.map((one, i) => {
    let it = one as Record<string, unknown>
    let product = String(it?.product ?? '')
    if (!product) {
      throw refuse('arguments', `items[${i}].product: name a product`)
    }
    let qty = Math.floor(Number(it?.qty ?? 1))
    if (!(qty > 0)) {
      throw refuse('arguments', `items[${i}].qty: how many, at least one`)
    }
    let options = String(it?.options ?? '').trim().slice(0, 60)
    return { product, qty, ...(options ? { options } : {}) }
  })
}

/**
 * Where the provider sends the buyer, from what the caller asked for.
 * Relative to the app's own root, always — so nothing in a page writes the
 * app's name and an installed copy sends its buyers back to itself.
 *
 * And it may not leave that root. This door is callable by a guest on an open
 * app, so an absolute URL from the wire would let a stranger have yaks.app's
 * own checkout hand buyers to a page they wrote. `new URL(asked, root)` resolves
 * the ordinary relative case and swallows the absolute one, so what is checked
 * is the answer rather than the input — a filter over the input would be a list
 * of the escapes somebody thought of.
 *
 * The answer is the address as `URL` writes it. A placeholder the provider
 * fills in on the way back is percent-encoded in it, and the provider writes
 * that back itself ({@link Sale.done}), after this check, so nothing about
 * where this points is decided by it.
 */
export let backAt = (root: string, asked: unknown): string => {
  let at = String(asked ?? '').trim()
  if (!at) return root
  let out: URL
  try {
    out = new URL(at, root)
  } catch {
    throw refuse('arguments', `${at} is not an address`)
  }
  if (!out.href.startsWith(root)) {
    throw refuse(
      'arguments',
      `success and cancel stay inside this app (${root})`,
    )
  }
  return out.href
}

/**
 * The checkout a cart makes, on the seller's account (@yaks/host/payments `Shops`):
 * its lines in dollars, the platform's rate, which the provider takes of the
 * payment, and the buyer sent back inside the app either way.
 *
 * Its tags say whose sale this is in the two words the webhook routes by, plus
 * the cart, and ride the payment as well as the checkout: a refund or a
 * dispute is about the payment and knows nothing of the checkout, so without
 * them it could not be told whose it was. The rate this sale was charged at
 * rides with it too. The rate is a setting (`feeOf`), so the number in force
 * when the checkout was made is not necessarily the number in force when the
 * webhook files the order minutes later, and what an order records has to be
 * what was taken.
 */
export let sale = (at: {
  space: string
  app: string
  lines: Line[]
  recurring?: { per: Per; app: string }
  packed: string
  bps: number
  email?: string
  success: string
  cancel: string
  buyer?: string | null
  via?: string | null
  source?: string
  arrived?: string
}): Sale => ({
  lines: at.lines,
  currency: 'usd',
  ...(at.recurring ? { per: at.recurring.per, cardOnly: true } : {}),
  bps: at.bps,
  ...(at.email ? { email: at.email } : {}),
  done: at.success,
  cancel: at.cancel,
  tags: {
    space: at.space,
    app: at.app,
    items: at.packed,
    ...(at.recurring ? { app_subscription: at.recurring.app } : {}),
    ...(at.buyer ? { buyer: at.buyer } : {}),
    ...(at.via ? { via: at.via } : {}),
    ...(at.source ? { source: at.source } : {}),
    ...(at.arrived ? { arrived: at.arrived } : {}),
    fee: String(at.bps),
  },
})

/** Why a space cannot take money right now, as the refusal a page shows, or
 * null where it can: selling is switched off here, the space's plan does not
 * sell, or its account is not connected or not finished. That last is the one
 * a page meets: a seller deploys their shop before they finish the
 * provider's form nearly every time. */
let closed = async (env: Selling, space: Space) => {
  let { name, shops: lent } = await env.payments()
  if (!lent.on()) {
    return json(503, 'no_selling', 'selling is not switched on here')
  }
  let upgrade = refusedSell(space, env)
  if (upgrade) return json(403, 'plus_required', upgrade)
  let where = selling(space)
  if (where == 'ready') return null
  return json(
    409,
    'not_selling',
    where == 'none'
      ? `${space.slug} has not connected a ${name} account — ask ` +
        'whoever runs this space to start selling, and nothing here can ' +
        'charge anybody until they have'
      : `${space.slug} has connected ${name} but has not finished ` +
        `setting up — ${name} has not said they may take payments yet`,
  )
}

let untested = () =>
  json(
    409,
    'test_only',
    'A draft takes test payments only, and the platform has none set up yet. ' +
      'Nothing was charged, and there is nothing to connect in this space.',
  )

/**
 * The door itself (apps.ts routes `/<app>/api/pay/checkout` here).
 *
 * The cart is priced from the app's own store, the one {@link sold} writes the
 * order to ({@link asApp}), whoever asks and whichever store their request is
 * served from: a stranger on a visit reads, and may write, a copy of the
 * sample, and a price there is theirs, not the seller's. Whether the caller
 * may buy at all is the app's `access`, answered by apps.ts before this.
 *
 * A space that is not ready is refused by name with the way out, because that
 * refusal is the one a page will actually meet: a seller deploys their shop
 * before they finish the provider's form nearly every time.
 */
export let buying = async (
  env: Selling,
  at: {
    space: Space
    app: string
    root: string
    paymentDomain?: string
    buyer?: string | null
    via?: string | null
    source?: string
    merchant?: boolean
    /** how the buyer's browser first came to the app
     * (@yaks/visits/arrival `fitted`), for the order to keep */
    arrived?: string
    /** the app as its draft shows it: priced from the draft's own rows and
     * paid in test, whatever the space sells through */
    draft?: App
  },
  body: unknown,
): Promise<Response> => {
  let test = at.draft ? await donationAccount(env, at.space, true) : null
  if (at.draft && !test) return untested()
  let shut = test ? null : await closed(env, at.space)
  if (shut) return shut
  let lent = test?.shops ?? await shops(env)
  // The seller's account, which makes it their charge rather than ours; the
  // house's is the platform's own, ''.
  let account = test ? test.account : at.space.seller!.account
  let items: Item[]
  let quote: Quote | undefined
  let recurring: { per: Per; app: string } | undefined
  let store: ReturnType<typeof asApp> | undefined
  let priceless: ReturnType<typeof priced> | undefined
  let success: string
  let cancel: string
  let embedded = (body as { embedded?: unknown })?.embedded === true
  try {
    let requested = body as {
      quote?: unknown
      quantity?: unknown
      destination?: unknown
    } | null
    let app = at.draft ?? await inApp(env, at.space, at.app)
    if (!app) throw refuse('missing', 'seller app not found')
    store = asApp(env, at.space, app)
    if (requested?.quote != null) {
      let issued = await readQuote(store, String(requested.quote))
      if (
        issued.shippingOptions &&
        (!at.merchant || !at.space.seller?.house || embedded)
      ) throw refuse('quote', 'this quote needs the seller’s hosted checkout')
      quote = checkedQuote(
        issued,
        {
          buyer: at.merchant ? issued.buyer : at.buyer,
          source: at.merchant || at.source == app.eid
            ? issued.source
            : at.source,
          seller: app.eid,
        },
        requested,
        Date.now(),
      )
    } else {
      items = cart(body)
      // One read, whatever the cart's length: the products it names, whole.
      // `.entity.eid=` and not `id=` — the bare form is the page's grammar and this
      // is a line built for the store (@yaks/store/page-wire `RIDERS` is the translation, and
      // this side of it never sees one).
      priceless = priced(
        await store.query(
          line`.entity.eid=${items.map((i) => i.product)}`,
        ) as Product[],
        items,
        lent.tag,
      )
      if (priceless.per) {
        if (!account) {
          throw refuse(
            'conflict',
            'Subscriptions need a connected seller account.',
          )
        }
        recurring = { per: priceless.per, app: app.eid }
      }
    }
    let asked = body as {
      success?: unknown
      cancel?: unknown
      email?: unknown
    }
    success = backAt(at.root, asked.success)
    cancel = backAt(at.root, asked.cancel)
  } catch (e) {
    return json(
      refusing(e, { request: 'POST /api/pay/checkout', app: at.app }),
      'refused',
      e instanceof Error ? e.message : String(e),
    )
  }
  let email = String((body as { email?: unknown })?.email ?? '').trim()
  try {
    // The rate as it stands right now, read fresh (`dirOf`): a sale is
    // charged what the owner set a moment ago, never what a cached row still
    // says. The house pays none: it would be paid to the platform itself.
    let house = !!at.space.seller?.house
    let bps = house ? 0 : await platformFee(env, at.space)
    let made = quote
      ? await checkoutQuote(store!, quote, {
        space: at.space.eid,
        app: at.app,
        bps,
        done: success,
        via: at.via,
        cancel,
        ...(email ? { email } : {}),
        ...(at.arrived ? { arrived: at.arrived } : {}),
      })
      : sale({
        space: at.space.eid,
        app: at.app,
        lines: priceless!.lines,
        recurring,
        packed: priceless!.packed,
        bps,
        ...(email ? { email } : {}),
        success,
        cancel,
        buyer: at.buyer,
        via: at.via,
        source: at.source,
        arrived: at.arrived,
      })
    let checkout = await openCheckout(
      lent,
      account,
      {
        ...made,
        descriptor: at.space.title || at.space.slug,
        ...at.draft ? { tags: { ...made.tags, draft: at.draft.eid } } : {},
      },
      embedded,
      at.paymentDomain ?? new URL(at.root).hostname,
    )
    return Response.json({
      ...checkout,
      ...(quote
        ? {
          quote: quote.id,
          source: quote.source,
          receipt: `${at.root.replace(/\/$/, '')}/api/pay/orders/${quote.id}`,
        }
        : {}),
    }, { headers: { 'cache-control': 'private, no-store' } })
  } catch (e) {
    if (refused(e)) {
      return json(
        refusing(e, { request: 'app checkout' }),
        'refused',
        (e as Error).message,
      )
    }
    defect(e, { request: `POST /${at.app}/api/pay/checkout` })
    return json(
      502,
      'checkout_failed',
      "we couldn't start that — it's been logged, try again in a minute",
    )
  }
}

/** The app's trusted service binding issues quotes before it asks a buyer
 * to pay. The HTTP caller is checked as the merchant by apps.ts. */
export let quoteDoor = async (
  req: Request,
  env: Selling,
  at: { space: Space; app: App },
  id?: string,
  close = false,
): Promise<Response> => {
  let store = asApp(env, at.space, at.app)
  try {
    if (req.method == 'GET' && id && !close) {
      return Response.json({ quote: await readQuote(store, id) })
    }
    // Every checkout of this app's quote that a buyer could still pay is
    // closed, so a newer offer can take its place; one paid already stays.
    if (req.method == 'POST' && id && close) {
      let quote = await readQuote(store, id)
      if (quote.seller != at.app.eid) {
        throw refuse('quote', 'quote seller must be this app')
      }
      // A draft's rows began as the live app's, so its quotes can share an id
      // with a checkout a real buyer has open: it closes only test ones.
      let test = at.app.shows && await donationAccount(env, at.space, true)
      if (at.app.shows && !test) return untested()
      let lent = test ? test.shops : await shops(env)
      return Response.json(
        await lent.close(
          test ? test.account : at.space.seller?.account ?? '',
          quote.id,
        ),
      )
    }
    if (req.method != 'POST' || id) {
      return Response.json({ error: 'method_not_allowed' }, { status: 405 })
    }
    let quote = await req.json().catch(() => null) as Quote | null
    if (!quote) throw refuse('quote', 'a complete quote is required')
    if (quote.seller != at.app.eid) {
      throw refuse('quote', 'quote seller must be this app')
    }
    return Response.json({ quote: await issueQuote(store, quote) })
  } catch (e) {
    return Response.json({
      error: {
        code: 'quote_failed',
        message: e instanceof Error ? e.message : String(e),
      },
    }, {
      status: refusing(e, { request: '/api/pay/quotes', app: at.app.slug }),
    })
  }
}

/** Merchant-only refund requests are recorded before an effect reaches the
 * provider. apps.ts verifies the app binding or the seller's editor role. */
export let refundDoor = async (
  req: Request,
  env: Selling,
  at: { space: Space; app: App },
  id?: string,
): Promise<Response> => {
  let store = asApp(env, at.space, at.app)
  try {
    if (req.method == 'GET' && id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) {
        throw refuse('refund', 'invalid refund identity')
      }
      let [row] = await store.query(line`.entity.eid=${id}`)
      if (!row?.refund_request) {
        return Response.json({ error: 'not_found' }, { status: 404 })
      }
      return Response.json(row)
    }
    if (req.method != 'POST' || id) {
      return Response.json({ error: 'method_not_allowed' }, { status: 405 })
    }
    let asked = await req.json().catch(() => null) as RefundAsk | null
    if (!asked) throw refuse('refund', 'a refund request is required')
    let request = await requestRefund(
      store,
      asked,
      new Date().toISOString(),
    )
    return Response.json({ refund: request, status: 'requested' }, {
      status: 202,
    })
  } catch (e) {
    return Response.json({
      error: {
        code: 'refund_failed',
        message: e instanceof Error ? e.message : String(e),
      },
    }, {
      status: refusing(e, { request: '/api/pay/refunds', app: at.app.slug }),
    })
  }
}

// ---- the order (T-34526) ---------------------------------------------------

/**
 * The entity a sale is written at, derived from the provider's own checkout id
 * rather than minted.
 *
 * This is the idempotence, and it is stronger than remembering event ids would
 * be. At-least-once delivery means the provider's word that a checkout
 * completed arrives twice for one sale; a minted eid would make two orders and
 * a remembered-event list would be a second thing to keep correct. Deriving it
 * means the second delivery addresses the row the first one wrote, derives the
 * same properties, and moves nothing — the same rule `moved` keeps for a
 * seller's row, one level up.
 *
 * Shaped as a uuid because that is what a store's eids are (src/edge.ts
 * `edgeEid` derives one the same way, off a sentence rather than a session).
 */
export let orderEid = (session: string): string => {
  let h = sha256(`order\x00${session}`).slice(0, 32)
  let variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)
  let s = `${h.slice(0, 12)}8${h.slice(13, 16)}${variant}${h.slice(17)}`
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${
    s.slice(16, 20)
  }-${s.slice(20)}`
}

/**
 * The `order` row one completed checkout makes, on the seller's `account`.
 *
 * `fee_cents` is derived here rather than read back off the provider. The
 * checkout carries no fee of its own (it lives on the payment), and one more
 * round trip to learn a number we computed on the way out would be a call that
 * can fail for nothing. It is derived from the rate the checkout carries
 * (`tags.fee`) and never from the rate in force now: the owner may have moved
 * it between the checkout and this event, and the order says what was taken.
 * A checkout made before that tag existed carries no rate and reads 0, which
 * is the fee those sales were charged.
 */
/** How the buyer's browser first came to the app, as its checkout's tags
 * carried it (@yaks/visits/arrival): the order's `arrived`, or nothing. */
export let cameBy = (
  o: Pick<Paid, 'tags'>,
): { arrived?: ReturnType<typeof arrived> } => {
  let came = arrival(String(o.tags.arrived ?? ''))
  return came ? { arrived: arrived(came) } : {}
}

export let orderOf = (o: Paid, account: string): Order => ({
  session: o.checkout,
  intent: o.payment,
  account,
  items: String(o.tags.items ?? '[]'),
  total_cents: o.total,
  fee_cents: fee(o.total, Math.max(0, Number(o.tags.fee ?? 0) || 0)),
  email: o.email,
  status: 'paid',
  ...(o.subscription ? { subscription: o.subscription } : {}),
  ...(o.subscription && o.payer ? { payer: o.payer } : {}),
})

/** What the buyer is told, in the app's own voice. Markdown, because that is
 * what an app's letters are (mail.ts, docs/mail.md) — one line per thing they
 * bought, and the total under it. */
export let receipt = (
  app: string,
  order: ReturnType<typeof orderOf>,
  items: Item[],
  named: (product: string) => string,
): { title: string; body: string } => {
  let money = (cents: number) => `$${(cents / 100).toFixed(2)}`
  return {
    title: `Your order from ${app}`,
    body: [
      'Thank you — your payment went through. Here is what you bought:',
      '',
      ...items.map((i) =>
        `- ${named(i.product)}${i.options ? ` (${i.options})` : ''} × ${i.qty}`
      ),
      '',
      `**Total ${money(order.total_cents)}**`,
      '',
      'Reply to this letter if anything is wrong with it — it reaches the ' +
      'seller directly.',
    ].join('\n'),
  }
}

// What the provider's word of a draft's test payment comes to: the live app
// sold nothing, so nothing of it is written there.
let DRAFTED = 'a draft’s test payment'

/**
 * One verified event about a seller's account, as the provider heard it at
 * its door (payment-doors.ts), applied.
 * Answers what it did, which is what the door says back: the provider ignores
 * the body, and a person reading the logs does not.
 *
 * What it can say, and why each matters:
 *   a seller's account changed  the provider changed its mind about a seller
 *   it revoked us               a seller disconnected US, from their own
 *                               dashboard — the one direction we cannot learn
 *                               about any other way
 *   a sale                      somebody bought something (T-34526)
 *   a payment moved             it was refunded or disputed (T-34526), or the
 *                               dispute was decided (T-37887)
 */
export let apply = async (env: Selling, heard: Shopped): Promise<string> => {
  let on = heard.account
  let dir = dirOf(env)
  let gift = giftTags(heard)
  if (
    gift?.draft || heard.about == 'sale' && heard.sale.tags.draft ||
    heard.about == 'term' && heard.tags.draft
  ) return DRAFTED
  if (gift?.donation_route || gift?.designation) {
    if (!on || !await verifiedDonation(env.SESSION_SECRET, on, gift)) {
      return 'not a platform donation route'
    }
    let borrower = await dir.at(gift.space)
    return borrower
      ? await recordGift(env, borrower, on, heard)
      : 'no space for this gift'
  }
  let payment = heard.about == 'payment' ? await heard.payment() : null
  let space = on
    ? await dir.seller(env.via, on)
    : await housed(dir, tagsOf(heard, payment).space)
  // An account we have no space for: a seller who disconnected, or another
  // platform's event at our door. Nothing to retry — a second delivery finds
  // the same nothing — so it is not filed and the door answers 200 rather than
  // making the provider repeat an unanswerable question for days. On the
  // platform's own account, a payment of the platform's plans, or of a space
  // no longer marked as the house.
  if (!space) {
    return on ? 'no space sells through that account' : 'not a house sale'
  }
  if (heard.about == 'seller') {
    // The id comes from the row we already hold, never from the payload: the
    // event was attributed by that id, and an account that answered a
    // different one would be the provider telling us it changed identity.
    let next = sellerOf({ ...heard.seller, account: on }, env.via)
    if (!Object.keys(env.moved(space.seller, next)).length) return 'unchanged'
    await wrote(env, space, next)
    if (!space.seller?.ready && next.ready) {
      await sellerWallets(env, { ...space, seller: next })
    }
    return `${space.slug} ${next.ready ? 'can' : 'cannot'} sell`
  }
  // The seller revoked us from their own dashboard. The account still exists
  // and is still theirs; what ended is our permission to act on it, so the row
  // comes off the space exactly the way `space_sell(disconnect: true)` takes it
  // off. Anything else would leave the space looking ready to sell through an
  // account that would refuse the next charge.
  if (heard.about == 'revoked') {
    await disconnect(env, space)
    return `${space.slug} disconnected`
  }
  if (heard.about == 'sale' && heard.sale.tags.purchase) {
    return await soldCopy(env, dir, space, on, heard.sale)
  }
  if (heard.about == 'sale') return await sold(env, space, on, heard.sale)
  if (heard.about == 'term' && heard.tags.purchase) {
    let bill = heard.invoice
    if (bill && bill.total > 0) {
      toldCopy(env, dir, space, `invoice|${bill.id}`, bill)
    }
    return heard.subscription
      ? await renew(dir, heard.subscription, heard.term)
      : 'not a subscription'
  }
  if (heard.about == 'term') {
    if (heard.invoice?.tags.fund) {
      return await giftInvoice(env, space, on, heard.invoice)
    }
    let app = heard.tags.app_subscription &&
      await dir.appId(heard.tags.app_subscription, space)
    if (!app || app.trashed || !heard.subscription) {
      return 'not an app subscription'
    }
    let term: Term | null | undefined
    let did = await syncTerm(
      asApp(env, space, app),
      on,
      heard.subscription,
      async () => term = await heard.term(),
    )
    let where = { app: app.title || app.slug, space: space.slug }
    let bill = heard.invoice
    if (bill && bill.total > 0) {
      env.told([], () =>
        news.paid(
          `invoice|${bill.id}`,
          { name: bill.name, who: bill.email || 'Someone' },
          bill.total,
          `for a subscription to ${where.app} in ${where.space}`,
        ), bill.email)
    }
    if (term?.ending && !bill) {
      let { ending } = term
      let [row] = await asApp(env, space, app).query(
        line`.order.subscription=${heard.subscription}`,
      ) as { order?: { email?: string } }[]
      let email = row?.order?.email ?? ''
      env.told([], () =>
        news.cancelled(
          heard.subscription,
          { who: email || 'Someone' },
          where,
          ending,
        ), email)
    }
    return did
  }
  if (heard.about == 'refund') {
    let refund = heard.refund
    let app = await inApp(env, space, String(refund.tags.app ?? ''))
    if (!app || !refund.tags.request) return 'not a merchant refund request'
    await recordRefund(
      asApp(env, space, app),
      refund.tags.request,
      refund,
      new Date().toISOString(),
      (error) => caught(error, { request: 'refund event', app: app.slug }),
    )
    return `${app.slug}: refund ${refund.status}`
  }
  if (heard.about == 'payment') {
    return await settled(env, space, heard.to, payment)
  }
  return 'nothing to do'
}

// A copy of a priced app paid for (@yaks/selling/purchases, D-464).
let soldCopy = async (
  env: Selling,
  dir: Directory,
  space: Space,
  account: string,
  sale: Paid,
) => {
  let did = await boughtCopy(
    dir,
    await shops(env),
    space,
    account,
    sale,
    env.CLOCK?.now() ?? Date.now(),
  )
  // The buyer's return may have recorded it first, and tells nobody. A
  // subscription's payments are told as its invoices.
  if (
    did != 'not paid' && did != 'not their app' && !sale.subscription &&
    sale.total > 0
  ) toldCopy(env, dir, space, `sale|${sale.checkout}`, sale)
  if (did == 'paid twice') await toldTwice(env, dir, space, sale)
  return did
}

// The maker's owners, told of a payment to give back. One that could not be
// stored throws, so the provider delivers the event again; the id has each
// owner told once.
let toldTwice = async (
  env: Selling,
  dir: Directory,
  maker: Space,
  sale: Paid,
) => {
  let [sold, buying, owners, { name }] = await Promise.all([
    dir.appAt(sale.tags.purchase),
    dir.at(sale.tags.purchase_space),
    dir.owners(maker),
    env.payments(),
  ])
  let { id, ...said } = paidTwice(sale, {
    app: sold?.app.title || 'an app',
    space: buying?.slug ?? 'a space since deleted',
    provider: name,
  })
  for (let to of owners) {
    await env.recordEvent(maker.eid, {
      ...said,
      to,
      about: sale.tags.purchase,
      id: `${id}|${to}`,
      needs: true,
    })
  }
}

let toldCopy = (
  env: Selling,
  dir: Directory,
  space: Space,
  id: string,
  o: Pick<Paid, 'tags' | 'name' | 'email' | 'total'>,
) =>
  env.told([], async () => {
    let app = (await dir.appAt(o.tags.purchase))?.app
    return news.paid(
      id,
      { name: o.name, who: o.email || 'Someone' },
      o.total,
      `for a copy of ${app?.title || 'an app'} from ${space.slug}`,
    )
  }, o.email)

let giftInvoice = (
  env: Selling,
  space: Space,
  account: string,
  invoice: NonNullable<Extract<Shopped, { about: 'term' }>['invoice']>,
) =>
  gave(env, space, account, {
    ...invoice,
    key: invoice.id,
    invoice: invoice.id,
  })

let giftTags = (heard: Shopped) => {
  let tags = heard.about == 'sale'
    ? heard.sale.tags
    : heard.about == 'term'
    ? heard.invoice?.tags
    : undefined
  return tags?.fund ? tags : undefined
}

let recordGift = async (
  env: Selling,
  space: Space,
  account: string,
  heard: Shopped,
) => {
  if (heard.about == 'sale' && heard.sale.tags.fundraiser) {
    let { tags, gift } = heard.sale
    if (!gift || tags.gift_mode != (gift.live ? 'live' : 'test')) {
      return 'fundraiser payment mode does not match checkout'
    }
    let app = await dirOf(env).appId(tags.gift_app, space)
    if (!app || app.trashed) {
      throw new Error('The fundraiser app for this payment is unavailable.')
    }
    return await confirmFundraiser(
      {
        graph: asApp(env, space, app),
        mail: fundraiserLetter(env, space, app),
      },
      account,
      heard.sale,
      gift.at,
      !gift.live,
    )
  }
  return heard.about == 'sale'
    ? sold(env, space, account, heard.sale)
    : heard.about == 'term' && heard.invoice
    ? giftInvoice(env, space, account, heard.invoice)
    : 'not a gift payment'
}

/** The sandbox carries only test gifts. Its signed checkout or invoice names
 * the destination space, since the test account can stand in for many spaces. */
export let sandboxGift = async (
  env: Selling,
  heard: Shopped,
): Promise<string> => {
  let account = heard.account
  if (!account || account != env.sandboxAccount) {
    return 'not a test gift'
  }
  let sale = heard.about == 'sale' ? heard.sale : undefined
  let bill = heard.about == 'term' ? heard.invoice : undefined
  let tags = giftTags(heard)
  if (!tags?.fund || !tags.space || tags.gift_mode != 'test') {
    return 'not a test gift'
  }
  if ((sale?.gift?.live ?? bill?.live) !== false) return 'not a test payment'
  if (tags.draft) return DRAFTED
  if (
    (tags.donation_route || tags.designation) &&
    !await verifiedDonation(env.SESSION_SECRET, account, tags)
  ) return 'not a platform donation route'
  let space = await dirOf(env).at(tags.space)
  if (!space) return 'no space for this gift'
  return await recordGift(env, space, account, heard)
}

// What an event about a sale carries: the checkout's tags, a refund's, or
// those of the payment it moved.
let tagsOf = (
  heard: Shopped,
  payment: Payment | null,
): Record<string, string> =>
  heard.about == 'sale'
    ? heard.sale.tags
    : heard.about == 'refund'
    ? heard.refund.tags
    : payment?.tags ?? {}

// The space a sale on the platform's own account was for, by the space its
// tags name, and only where that space is marked as the house: an event on
// our own account carries no account to find a seller by.
let housed = async (dir: Directory, space?: string) => {
  let found = space ? await dir.at(space) : null
  return found?.seller?.house ? found : null
}

// ---- the sale, written into the app's own store ----------------------------

/** The app one of these events happened in, off the tags we put on the
 * checkout. Null for a sale in an app that has since been deleted, or for a
 * charge somebody made on the seller's account outside this platform — which is
 * a normal thing for a merchant to do and is none of our business. */
let inApp = async (env: Selling, space: Space, slug: string) => {
  if (!slug) return null
  let dir = dirOf(env)
  let app = await dir.app(space, slug)
  return app && !app.trashed ? app : null
}

/** Where a quoted checkout sent its buyer once they paid, as its frozen
 * request says (service-quotes.ts `checkoutQuote`): the app's page for the
 * order, with the provider's placeholder for the checkout filled in as the
 * provider filled it. */
let returnedTo = (done: string | undefined, session: string) =>
  done?.replace(
    /\{CHECKOUT_SESSION_ID\}|%7BCHECKOUT_SESSION_ID%7D/gi,
    session,
  )

/**
 * A completed checkout, as one batch into the app's store: the order, the buyer
 * as an entity, and the letter to them.
 *
 * One batch on purpose. A store applies it atomically, so there is no state
 * where the money is recorded and the receipt is not, or the other way round —
 * and because the order's eid is derived from the checkout, a redelivery
 * writes the identical batch and the store moves nothing.
 *
 * Only a checkout whose money is there is an order: one completed with its
 * payment still processing (a bank debit, say) is left for the word that
 * follows, and answered plainly here.
 */
let sold = async (env: Selling, space: Space, account: string, o: Paid) => {
  if (o.failed && o.tags.fund && o.tags.bank_debit) {
    return await failedGift(env, space, o)
  }
  if (!o.paid) return `not paid yet (${o.status})`
  if (o.tags.fund) {
    // A monthly gift's first month is its first invoice, heard on its own.
    return o.subscription
      ? 'a monthly gift is recorded by its invoices'
      : await gave(env, space, account, {
        key: o.checkout,
        session: o.checkout,
        total: o.total,
        email: o.email,
        ...(o.name ? { name: o.name } : {}),
        at: o.gift?.at ?? new Date().toISOString(),
        live: o.gift?.live,
        tags: o.tags,
      })
  }
  let slug = String(o.tags.app ?? '')
  let app = o.tags.app_subscription
    ? await dirOf(env).appId(o.tags.app_subscription, space)
    : await inApp(env, space, slug)
  if (!app || app.trashed) return `no app ${slug || '?'} in ${space.slug}`
  let store = asApp(env, space, app)
  let subscription = o.subscription
  let term = async () => {
    if (!subscription) return
    let lent = await shops(env)
    await syncTerm(
      store,
      account,
      subscription,
      () => lent.term(account, subscription),
    )
  }
  let quote = o.tags.quote ? await readQuote(store, o.tags.quote) : undefined
  if (quote && quote.seller != app.eid) {
    throw new Error('quote names another seller')
  }
  let quoted = quote && quotedOrder(quote, o)
  let order = { ...orderOf(o, account), ...quoted }
  if (!order.session) return 'a session with no id'
  let items = unpacked(order.items)
  // What the products are called, for the letter. Read from the app's own
  // store, because the checkout carries the name the buyer saw and this is the
  // name the seller wrote — and a product renamed between the sale and the
  // receipt should read as it does today.
  let named = new Map<string, string>()
  if (items.length) {
    for (
      let row of await store.query(
        line`.entity.eid=${items.map((i) => i.product)}`,
      ) as Product[]
    ) named.set(row.entity.eid, row.doc?.title ?? '')
  }
  let eid = orderEid(order.session)
  let [existing] = await store.query(line`.entity.eid=${eid}`)
  if (existing?.order) {
    await term()
    return 'unchanged'
  }
  let checkout = quote && await frozenCheckout(store, quote)
  let browser = quote ? checkout?.via : o.tags.via
  let letter = quote && quoted
    ? quotedLetter(app.title || app.slug, quote, { ...quoted, ...order }, {
      paid: new Date().toISOString(),
      page: returnedTo(checkout?.sale.done, order.session),
    })
    : receipt(
      app.title || app.slug,
      order,
      items,
      (p) => named.get(p) || 'Item',
    )
  let rows = protectedSale([
    {
      entity: { eid },
      doc: { title: letter.title },
      order,
      ...cameBy(o),
      $was: { order: { session: null } },
    },
    // The buyer as a row of their own, and the letter hanging off it — the
    // shape every app's mailbox uses (docs/mail.md). No `deliver` where there
    // is no address to deliver to, which is a sale the provider took without one; the
    // order still lands, because the money still moved.
    ...(order.email
      ? [
        { entity: { eid: '$them' }, email: { address: order.email } },
        {
          entity: { eid: derivedEid(`${eid}-letter`) },
          doc: letter,
          // From the seller by name, at the address its receipt gives where
          // the app holds it (graph.ts `#posting`), else its own.
          mail: {
            name: app.title || app.slug,
            ...(quote?.receipt?.contact ? { from: quote.receipt.contact } : {}),
          },
          deliver: { to: '$them' },
        },
      ]
      : []),
  ], { buyer: o.tags.buyer, via: o.tags.via })
  let writer = {
    'x-yak-person': app.eid,
    'x-yak-role': 'editor',
    ...(browser ? { 'x-yak-via': instrumentEid(browser) } : {}),
  }
  await store.apply(rows, writer).catch((e) => {
    if (!(e instanceof Stale)) throw e
  })
  // A subscription's payments are heard as its invoices, the first among
  // them (`apply`), so its checkout is not told twice.
  if (!subscription && order.total_cents > 0) {
    let what = items.map((i) =>
      `${named.get(i.product) || 'Item'}${
        i.options ? ` (${i.options})` : ''
      } × ${i.qty}`
    ).join(', ')
    env.told([], () =>
      news.paid(
        `sale|${order.session}`,
        { name: o.name, who: order.email || 'Someone' },
        order.total_cents,
        `to ${app.title || app.slug} in ${space.slug}${
          what ? `: ${what}` : ''
        }`,
      ), order.email)
  }
  await term()
  return `${app.slug}: paid ${order.total_cents}`
}

/**
 * A refund or a dispute, as one property moving on the order it is about.
 *
 * Neither knows anything about a checkout, so both are found by the payment,
 * which is why the checkout's tags ride the payment as well (`sale` above):
 * the payment the provider names says which app it happened in.
 *
 * A refund that finds no order is not a break: a merchant refunds charges they
 * made outside this platform too, on the same account.
 */
let settled = async (
  env: Selling,
  space: Space,
  to: Settled,
  payment: Payment | null,
) => {
  let app = payment && await inApp(env, space, String(payment.tags.app ?? ''))
  if (!payment || !app) return 'not a sale of ours'
  let store = asApp(env, space, app)
  let [row] = await store.query(line`.order.intent=${payment.id}`) as {
    entity: { eid: string }
    order?: {
      status?: string
      refunded_cents?: number
      total_cents?: number
      email?: string
    }
  }[]
  if (!row) return 'no order for that payment'
  if (payment.refunded != null && payment.total != null && payment.fee) {
    await (await shops(env)).refundFee(
      payment.fee,
      payment.refunded,
      payment.total,
    )
  }
  let refunded = Math.max(
    row.order?.refunded_cents ?? 0,
    payment.refunded ?? 0,
  )
  let refundMoved = payment.refunded != null &&
    refunded != row.order?.refunded_cents
  if (row.order?.status == 'refunded' && to == 'partially_refunded') {
    return 'unchanged'
  }

  // A dispute decided undoes the dispute and nothing else: an order refunded
  // meanwhile stays refunded.
  let closed = to == 'lost' || to == 'restored'
  if (closed && row.order?.status != 'disputed') return 'unchanged'
  let status = to == 'restored' ? 'paid' : to
  // A dispute on an order already disputed, or a redelivery: the property is
  // already where it is going, so nothing is written.
  if (row.order?.status == status && !refundMoved) return 'unchanged'
  await store.apply([{
    entity: { eid: row.entity.eid },
    order: { status, ...(refundMoved ? { refunded_cents: refunded } : {}) },
  }])
  // What this event gave back: what the refunds come to now past what the
  // order held, or, from an event that names no sum, the rest of a whole one.
  let was = row.order?.refunded_cents ?? 0
  let back = refundMoved
    ? refunded - was
    : status == 'refunded'
    ? (row.order?.total_cents ?? 0) - was
    : 0
  if (back > 0) {
    let email = row.order?.email ?? ''
    env.told([], () =>
      news.refunded(
        `${payment.id}|${was + back}`,
        { who: email || 'someone' },
        back,
        { app: app.title || app.slug, space: space.slug },
      ), email)
  }
  return `${app.slug}: ${status}`
}

// ---- gifts (T-3630) --------------------------------------------------------
//
// A gift is a sale of nothing: the donor gives to one of the app's `fund`
// rows, on its own or a lent account, at the receiving space's rate. A
// one-time gift is a payment-mode checkout; a monthly one a subscription,
// each month of which arrives as a paid invoice. Each payment is one `gift`
// row and one receipt letter, written when the provider says it was paid
// (`gave`), and a monthly gift's receipt links to the provider's portal on the
// space's account, where the donor changes or cancels it (`giftPortal`).

/**
 * The giving door (apps.ts routes `/<app>/api/pay/give` here): `{fund, cents,
 * monthly, cover, email, success, cancel}`, answered with the provider's
 * checkout address. The fund is read off the app's own row and the amount is
 * the donor's own, so nothing here takes a price from a page that it should
 * not: what a donor may change is what they give.
 */
export let giving = async (
  env: Selling,
  at: {
    space: Space
    app: string
    root: string
    paymentDomain?: string
    buyer?: string | null
    via?: string | null
    /** as {@link buying}'s */
    draft?: App
  },
  body: unknown,
): Promise<Response> => {
  let made: Sale
  let target: DonationTarget
  try {
    let app = at.draft ?? await inApp(env, at.space, at.app)
    if (!app) throw refuse('missing', 'app not found')
    let asked = (body ?? {}) as Record<string, unknown>
    let id = String(asked.fund ?? '')
    let [row] = /^[0-9a-f-]{36}$/i.test(id)
      ? await asApp(env, at.space, app).query(line`.entity.eid=${id}`)
      : []
    if (!row?.fund) throw refuse('missing', `no fund ${id || '?'} in this app`)
    let fund = fundOf(row as Parameters<typeof fundOf>[0])
    let { test, account: connection } = await fundPayment(
      env,
      at.space,
      fund,
      !!at.draft,
    )
    if (typeof asked.test == 'boolean' && asked.test != test) {
      return json(
        409,
        'mode_changed',
        'Payment mode changed. Reload the Give page and try again.',
      )
    }
    if (test && !connection) {
      return json(
        409,
        'test_only',
        'This fund is in test mode. A sandbox connection is required.',
      )
    }
    if (!test && refusedSell(at.space, env)) {
      return json(403, 'plus_required', refusedSell(at.space, env)!)
    }
    if (!connection) {
      return json(
        409,
        'not_connected',
        'This fund needs a connected payment account.',
      )
    }
    target = connection
    let lent = target.shops
    let mode = lent.mode()
    let priced = charge(
      asked,
      lent.costs.card,
      lent.minimum('usd'),
      lent.costs.recurring,
    )
    if ('refused' in priced) throw refuse('arguments', priced.refused)
    let email = String(asked.email ?? '').trim()
    let { designation } = target
    let description = designation && `Designated: ${designation}`
    let bankDebit = asked.embedded === true && asked.bankDebit === true &&
      !priced.asked.monthly && !priced.charge.covered
    let name = `${priced.asked.monthly ? 'Monthly gift' : 'Gift'} to ${
      designation ?? fund.title
    }`
    made = {
      lines: [{
        name,
        ...(designation && designation != fund.title
          ? { description: fund.title }
          : {}),
        cents: priced.charge.total,
        qty: 1,
      }],
      currency: 'usd',
      cardOnly: true,
      ...(bankDebit ? { bankDebit } : {}),
      ...(priced.asked.monthly ? { per: 'month' as const } : {}),
      // yaks.app takes no fee on a gift, whatever the space's rate on sales.
      bps: 0,
      ...(email ? { email } : {}),
      descriptor: at.space.title || at.space.slug,
      ...(description ? { description, statementSuffix: designation } : {}),
      done: backAt(at.root, asked.success),
      cancel: backAt(at.root, asked.cancel),
      tags: {
        space: at.space.eid,
        app: at.app,
        fund: id,
        ...mode ? { gift_mode: mode } : {},
        covered: String(priced.charge.covered),
        ...(bankDebit ? { bank_debit: 'true' } : {}),
        ...(designation ? { designation, gift_app: app.eid } : {}),
        ...(at.buyer ? { buyer: at.buyer } : {}),
        ...(at.via ? { via: at.via } : {}),
        ...(at.draft ? { draft: at.draft.eid } : {}),
      },
    }
    if (designation) {
      if (!env.SESSION_SECRET) {
        throw new Error('Donation signing is unavailable')
      }
      made.tags.donation_route = await signDonation(
        env.SESSION_SECRET,
        target.account,
        made.tags,
      )
    }
    if (typeof asked.key == 'string' && /^[0-9a-f-]{36}$/i.test(asked.key)) {
      made.key = sha256(
        JSON.stringify([target.account, asked.key, made]),
      )
    }
  } catch (e) {
    return json(
      refusing(e, { request: 'POST /api/pay/give', app: at.app }),
      'refused',
      e instanceof Error ? e.message : String(e),
    )
  }
  try {
    return Response.json(
      await openCheckout(
        target.shops,
        target.account,
        made,
        (body as { embedded?: unknown })?.embedded === true,
        at.paymentDomain ?? new URL(at.root).hostname,
      ),
      { headers: { 'cache-control': 'private, no-store' } },
    )
  } catch (e) {
    if (refused(e)) {
      return json(
        refusing(e, { request: 'donation checkout' }),
        'refused',
        (e as Error).message,
      )
    }
    defect(e, { request: `POST /${at.app}/api/pay/give` })
    return json(
      502,
      'checkout_failed',
      "we couldn't start that — it's been logged, try again in a minute",
    )
  }
}

/** A donor may read the outcome of a checkout belonging to this app and fund. */
export let giftStatus = async (
  env: Selling,
  space: Space,
  app: App,
  params: URLSearchParams,
): Promise<Response> => {
  let id = params.get('fund') ?? ''
  let checkout = params.get('payment') ?? ''
  let missing = () => json(404, 'missing', 'Gift checkout unavailable.')
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[\w-]{1,200}$/.test(checkout)) {
    return missing()
  }
  let [row] = await asApp(env, space, app).query(line`.entity.eid=${id}&.fund`)
  if (!row) return missing()
  let fund = fundOf(row as Parameters<typeof fundOf>[0])
  let { test, account: target } = await fundPayment(
    env,
    space,
    fund,
    !!app.shows,
  )
  let sale = target && await target.shops.paid(target.account, checkout)
  if (!sale && fund.autoLive && !test) {
    let sandbox = await donationAccount(env, space, true)
    sale = sandbox && await sandbox.shops.paid(sandbox.account, checkout)
  }
  if (
    !sale || sale.tags.space != space.eid || sale.tags.app != app.slug ||
    sale.tags.fund != id
  ) return missing()
  return Response.json({ status: giftOutcome(sale) }, {
    headers: { 'cache-control': 'private, no-store' },
  })
}

/** The provider's estimated processing rates for direct gifts. */
export let giftRates = async (env: Selling): Promise<Response> => {
  let { card, bankDebit } = (await shops(env)).costs
  return Response.json({ card, bankDebit })
}

let fundraiserLetter = (env: Selling, space: Space, app: App) =>
async (
  address: string,
  id: string,
  order: Parameters<typeof fundraiserReceipt>[0],
  at: string,
) => {
  let copy = await env.copy(space, app)
  let letter = fundraiserReceipt(order, at, copy)
  return protectedSale(
    letterTo(address, derivedEid(`fundraiser receipt ${id}`), letter),
    {},
  )
}

export let fundraising = async (
  env: Selling,
  at: { space: Space; app: App; root: string; paymentDomain: string },
  body: unknown,
): Promise<Response> => {
  try {
    let value = await fundraiserCheckout({
      graph: asApp(env, at.space, at.app),
      app: at.app.eid,
      space: at.space.eid,
      designation: at.space.title || at.space.slug,
      target: async (test) => {
        let target = await donationAccount(
          env,
          at.space,
          test || !!at.app.shows,
        )
        if (target && target.shops.mode() != 'test') {
          let upgrade = refusedSell(at.space, env)
          if (upgrade) throw refuse('forbidden', upgrade)
        }
        return target && { ...target, bps: await platformFee(env, at.space) }
      },
      provider: async (test) => {
        let primary = await shops(env)
        return (test || at.app.shows) && primary.mode() != 'test'
          ? (await env.sandboxPayments()).shops
          : primary
      },
      sign: (account, tags) => {
        if (!env.SESSION_SECRET) {
          throw new Error('Donation signing is unavailable')
        }
        return signDonation(env.SESSION_SECRET, account, tags)
      },
      back: (success) => backAt(at.root, success),
      checkout: async (target, sale) => {
        let answer = await openCheckout(
          target.shops,
          target.account,
          sale,
          true,
          at.paymentDomain,
        )
        if (!answer.checkout) throw new Error('No in-page checkout returned')
        return answer.checkout
      },
      mail: fundraiserLetter(env, at.space, at.app),
    }, body)
    return Response.json(value, {
      headers: { 'cache-control': 'private, no-store' },
    })
  } catch (e) {
    let status = refusing(e, {
      request: 'POST /api/pay/fundraiser',
      app: at.app.slug,
    })
    return json(
      status,
      status >= 500 ? 'checkout_failed' : 'refused',
      status >= 500
        ? 'Payment is unavailable. Please try again.'
        : (e as Error).message,
    )
  }
}

/** What a gift of `cents` charges with the fee covered, as the giving door
 * would charge it (`GET /api/pay/give?cents=`), so the page shows the donor
 * the exact amount before they choose. */
export let covered = async (
  env: Selling,
  cents: unknown,
  monthly = false,
): Promise<Response> => {
  let lent = await shops(env)
  let priced = charge(
    { cents: Number(cents), cover: true, monthly },
    lent.costs.card,
    lent.minimum('usd'),
    lent.costs.recurring,
  )
  return 'refused' in priced
    ? json(400, 'refused', priced.refused)
    : Response.json(priced.charge)
}

/** One payment of a gift, as the provider said it was paid. */
type Given = {
  /** the provider's id for this payment: the checkout or the invoice */
  key: string
  session?: string
  invoice?: string
  subscription?: string
  payer?: string
  total: number
  email: string
  name?: string
  at: string
  live?: boolean
  tags: Record<string, string>
}

/** The gift row's eid, derived from the payment, so a redelivery writes the
 * same row and moves nothing. */
export let giftEid = (key: string): string => derivedEid(`gift\x00${key}`)

/**
 * A gift paid, as one batch into the app's store, as `sold` writes an order:
 * the `gift` row and the receipt to the donor. A monthly gift's receipt
 * carries a sealed link to its portal (`giftPortal`), good for as long as the
 * gift is, since a donor finds it months later.
 */
let gave = async (env: Selling, space: Space, account: string, g: Given) => {
  if (!account || g.tags.space != space.eid) {
    return 'not a connected gift'
  }
  if (!g.key || !(g.total > 0)) return 'a gift of nothing'
  if (g.tags.gift_mode && g.tags.gift_mode != (g.live ? 'live' : 'test')) {
    return 'gift payment mode does not match checkout'
  }
  let slug = String(g.tags.app ?? '')
  let app = g.tags.donation_route
    ? await dirOf(env).appId(g.tags.gift_app, space)
    : await inApp(env, space, slug)
  if (!app || app.trashed) return `no app ${slug || '?'} in ${space.slug}`
  let store = asApp(env, space, app)
  let eid = giftEid(g.key)
  let [existing] = await store.query(line`.entity.eid=${eid}`)
  if (existing?.gift) return 'unchanged'
  let [row] = await store.query(line`.entity.eid=${g.tags.fund}`)
  let fund = fundOf((row ?? {}) as Parameters<typeof fundOf>[0])
  if (fund.test && g.live && g.tags.gift_mode != 'live') {
    return 'fund is test only'
  }
  let test = g.live === false
  let monthly = !!g.subscription
  let covered = Math.min(g.total, Math.max(0, Number(g.tags.covered) || 0))
  let cancel = monthly && env.SESSION_SECRET
    ? `${env.appUrl(space, app)}api/pay/gifts/${eid}?ticket=${await seal(
      'gift',
      { app: app.eid, gift: eid },
      env.SESSION_SECRET,
    )}`
    : undefined
  let letter = giftReceipt(
    fund,
    {
      total: g.total,
      covered,
      at: g.at,
      monthly,
      test,
      designation: g.tags.designation,
    },
    cancel,
  )
  await store.apply(protectedSale([
    {
      entity: { eid },
      doc: { title: letter.title },
      gift: {
        ...(row ? { fund: g.tags.fund } : {}),
        ...(g.session ? { session: g.session } : {}),
        ...(g.invoice ? { invoice: g.invoice } : {}),
        ...(g.subscription ? { subscription: g.subscription } : {}),
        ...(g.payer ? { payer: g.payer } : {}),
        account,
        total_cents: g.total,
        covered_cents: covered,
        test,
        ...(g.tags.designation ? { designation: g.tags.designation } : {}),
        holder: fund.holder,
        statement: fund.statement,
        email: g.email,
        ...(g.name ? { name: g.name } : {}),
        ...(monthly ? { per: 'month' } : {}),
        at: g.at,
      },
      $was: { gift: { at: null } },
    },
    ...(g.email ? letterTo(g.email, derivedEid(`${eid}-letter`), letter) : []),
  ], { buyer: g.tags.buyer, via: g.tags.via }))
  env.told([], () =>
    news.paid(
      `gift|${eid}`,
      { name: g.name, who: g.email || 'Someone' },
      g.total,
      `as a gift to ${g.tags.designation || fund.title} in ${
        app.title || app.slug
      } (${space.slug})${test ? ', a test' : ''}`,
      monthly ? 'month' : null,
    ), g.email)
  return `${app.slug}: gift ${g.total}`
}

// A letter and the address it goes to, as an app's mailbox keeps them
// (docs/mail.md).
let letterTo = (
  address: string,
  eid: string,
  letter: { title: string; body: string },
  them = derivedEid(`giving/recipient/${eid}`),
) => [
  { entity: { eid: them }, email: { address } },
  { entity: { eid }, doc: letter, mail: {}, deliver: { to: them } },
]

let failedGift = async (env: Selling, space: Space, sale: Paid) => {
  let { tags, gift, email, checkout } = sale
  if (
    !email || !checkout || tags.space != space.eid || !gift ||
    tags.gift_mode != (gift.live ? 'live' : 'test')
  ) {
    return 'no bank gift failure to deliver'
  }
  let app = tags.donation_route
    ? await dirOf(env).appId(tags.gift_app, space)
    : await inApp(env, space, tags.app)
  if (!app || app.trashed) return 'no app for this gift'
  let store = asApp(env, space, app)
  let eid = derivedEid(`failed gift ${checkout}`)
  let [held] = await store.query(line`.entity.eid=${eid}`)
  if (held?.doc) return 'unchanged'
  let [to, mail] = letterTo(email, eid, bankFailure(gift.live))
  await store.apply(protectedSale([
    to,
    { ...mail, $was: { doc: { title: null } } },
  ], { buyer: tags.buyer, via: tags.via }))
  return `${app.slug}: bank gift failed`
}

/** A gift row as the store answers it. */
type GiftRow = {
  entity: { eid: string }
  gift?: {
    fund?: string
    payer?: string
    account?: string
    subscription?: string
    test?: boolean
    holder?: string
    statement?: string
    email?: string
    total_cents?: number
    covered_cents?: number
    per?: string
    at?: string
  }
}

/**
 * The portal on the space's account where a monthly gift's donor changes or
 * cancels it: the receipt's link, its ticket sealed for this gift in this app,
 * answered with a redirect to the provider's page, which hands them back to
 * the app. A ticket for another gift, or none, finds nothing. The provider
 * opens no portal for a gift that already ended, so a donor who returns to the
 * link after cancelling is answered with `ended`.
 */
export let giftPortal = async (
  env: Selling,
  at: { space: Space; app: App },
  gift: string,
  ticket: string,
  ended: () => Response,
): Promise<Response> => {
  let sealed = env.SESSION_SECRET
    ? await opened<{ app: string; gift: string }>(
      'gift',
      ticket,
      env.SESSION_SECRET,
    )
    : null
  if (sealed?.app != at.app.eid || sealed.gift != gift) {
    return json(404, 'not_found', 'no gift here by that link')
  }
  let [row] = await asApp(env, at.space, at.app).query(
    line`.entity.eid=${gift}`,
  ) as GiftRow[]
  let { payer, account, subscription, test } = row?.gift ?? {}
  if (!payer || !account || !subscription) {
    return json(404, 'not_found', 'that gift does not repeat')
  }
  let lent: Shops | undefined
  try {
    lent = await shops(env)
    if (test && lent.mode() != 'test') {
      lent = (await env.sandboxPayments()).shops
    }
    if (test ? lent.mode() != 'test' : lent.mode() == 'test') {
      return json(
        409,
        'wrong_mode',
        'This gift belongs to another payment mode.',
      )
    }
    return Response.redirect(
      await lent.portal(
        account,
        payer,
        subscription,
        env.appUrl(at.space, at.app),
      ),
      303,
    )
  } catch (e) {
    let term = await lent?.term(account, subscription).catch(() => null)
    let now = env.CLOCK?.now() ?? Date.now()
    if (term?.ending && Date.parse(term.ending) <= now) return ended()
    defect(e, { request: `GET /${at.app.slug}/api/pay/gifts` })
    return json(
      502,
      'portal_failed',
      "we couldn't open that — it's been logged, try again in a minute",
    )
  }
}

/**
 * Year-end statements (`POST /pay/statements {year}`, the seller's): one
 * letter per donor and fund listing that calendar year's gifts and their
 * total. Each letter's eid is derived from the year, the fund and the
 * address, so asking again sends nobody a second one.
 */
export let statements = async (
  env: Selling,
  at: { space: Space; app: App },
  body: unknown,
): Promise<Response> => {
  let year = Number((body as { year?: unknown } | null)?.year)
  if (!Number.isInteger(year) || year < 2000 || year > 9999) {
    return json(400, 'refused', 'year: the calendar year, such as 2026')
  }
  let store = asApp(env, at.space, at.app)
  let test = (await shops(env)).mode() == 'test'
  let from = `${year}-01-01T00:00:00.000Z`
  let to = `${year + 1}-01-01T00:00:00.000Z`
  let gifts =
    (await store.query(line`.gift.at>=${from}&.gift.at<${to}`) as GiftRow[])
      .filter((r) => r.gift?.email && !!r.gift.test == test)
  let by = Map.groupBy(
    gifts,
    (r) =>
      JSON.stringify([
        r.gift!.fund ?? '',
        r.gift!.holder,
        r.gift!.email!.trim().toLowerCase(),
      ]),
  )
  let funds = new Map<string, Fund>()
  for (let id of new Set(gifts.map((r) => r.gift!.fund).filter(Boolean))) {
    let [row] = await store.query(line`.entity.eid=${id!}`)
    funds.set(id!, fundOf((row ?? {}) as Parameters<typeof fundOf>[0]))
  }
  let eid = (key: string) =>
    derivedEid(`statement\x00${year}\x00${test}\x00${key}`)
  let sent = new Set(
    by.size
      ? (await store.query(line`.entity.eid=${[...by.keys()].map(eid)}`))
        .map((r) => r.entity.eid)
      : [],
  )
  let rows = [...by].filter(([key]) => !sent.has(eid(key))).flatMap(
    ([key, mine]) => {
      let { fund, email, holder, statement: words } = mine[0].gift!
      let named = funds.get(fund ?? '') ?? fundOf({})
      let letter = statement(
        {
          ...named,
          holder: holder ?? named.holder,
          statement: words ?? named.statement,
        },
        year,
        mine.map((r) => ({
          total: r.gift!.total_cents ?? 0,
          covered: r.gift!.covered_cents ?? 0,
          at: r.gift!.at!,
          monthly: r.gift!.per == 'month',
        })),
      )
      return letterTo(email!, eid(key), letter)
    },
  )
  if (rows.length) await store.apply(protectedSale(rows, {}))
  return Response.json({ year, letters: rows.length / 2 })
}

// ---- the owner's door (T-34554) --------------------------------------------

let json = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

/**
 * The pricing page as it is served: the file, with the live rate in its one
 * marked element. A directory that will not answer is the page with its own
 * number in it, never a pricing page that does not serve — the same bargain
 * `gallery.made` makes for the home page's showcase.
 */
export let priceAt = async (
  dir: Directory,
  file: Response,
): Promise<Response> => {
  let html = await file.text()
  let bps = await feeOf(dir).catch((e) => {
    caught(e, { request: 'pricing fee' })
    return null
  })
  let headers = new Headers(file.headers)
  // The two headers that describe the bytes: the body just changed length, and
  // it is no longer the file that etag names.
  headers.delete('content-length')
  headers.delete('etag')
  if (bps == null) headers.set('cache-control', 'private, no-store')
  return new Response(quoted(html, bps ?? 0), { status: file.status, headers })
}

/**
 * `/api/fee` reads or sets the platform default. `/api/space-fee?space=…`
 * reads a space's effective fee or sets its override. The separate path keeps
 * a scoped write from reaching an older release's platform-wide writer.
 *
 * The gate is A seat in `yak`, the platform's own space: whoever owns that row
 * owns the platform, which is the same authority `space_sell` and the meter
 * already answer to. A website session or an OAuth token identifies the caller;
 * a pasted grant does not. The connector's tool roster does not expose this door.
 *
 * It writes through `stamp`, which empties the directory's read cache, so the
 * rate a sale is charged is the rate set a moment ago rather than one a TTL
 * later. Under `/api/`, so the same-origin guard (@yaks/platform/routes `guarded`) stands in
 * front of it: sibling spaces are same-site, and without that guard a page in
 * anybody's space could aim a form at this door and the owner's cookie would
 * ride along. A CLI sends no `Origin` at all and is unaffected.
 */
export let fees = async (
  req: Request,
  env: Selling,
  scoped = false,
): Promise<Response> => {
  let at = await platformOwner(req, env, 'the fee is set')
  if (at instanceof Response) return at
  let { dir, meta, who } = at
  let slug = scoped ? new URL(req.url).searchParams.get('space') : null
  let space = scoped ? slug && await dir.space(slug) : meta
  if (!space) return json(404, 'no_space', 'no space has that name')
  let shown = (bps: number) =>
    Response.json({
      bps,
      rate: rate(bps),
      ...(scoped ? { space: space.slug } : {}),
    })
  if (req.method == 'POST') {
    // Read as digits and not as a number: `Number('')` and `Number(null)` are
    // both 0, so a post that named no rate at all would otherwise read as the
    // owner setting the fee to nothing.
    let said = (await req.formData()).get('bps')
    let digits = typeof said == 'string' && /^\d+$/.test(said)
    let bps = digits ? Number(said) : NaN
    if (!Number.isInteger(bps) || bps > MOST) {
      return json(
        400,
        'bad_fee',
        `the fee is whole basis points, 0 to ${MOST}: ` +
          `${said == null || said == '' ? '(nothing)' : said} is not one`,
      )
    }
    await env.stamp({
      entities: [{ entity: { eid: space.eid }, fee: { bps } }],
    }, { actor: { by: who.actor ?? who.person!, via: who.via } })
    return shown(bps)
  }
  if (req.method != 'GET') {
    return json(405, 'method_not_allowed', 'get the fee, or post one')
  }
  return shown(await feeOf(dir, space))
}

/** The platform's own space and the caller, where the caller owns it, which
 * is owning the platform; else the refusal, saying what only an owner does:
 * the gate of every door that sets something for the whole platform. */
export let platformOwner = async (
  req: Request,
  env: Selling,
  what: string,
): Promise<Response | { dir: Directory; meta: Space; who: SellerWho }> => {
  let dir = dirOf(env)
  let meta = await dir.platform()
  if (!meta) {
    return json(503, 'no_platform', 'the directory has not seeded yet')
  }
  let who = await env.adminWho(req, (person) => dir.role(meta, person))
  return who.role == 'owner'
    ? { dir, meta, who }
    : json(403, 'not_owner', `${what} by an owner of ${meta.slug}`)
}

/**
 * `GET /api/house?space=<slug>` reads whether a space sells as the house, on
 * the platform's own account, and `POST /api/house` (`space=<slug>`,
 * `house=true` or `false`) marks it or takes the mark off: `yak admin house`
 * on the owner's box, and the only writer of `seller{house}`. Gated as the
 * fee is: the platform pays the house's fees. A space selling through an
 * account of its own stops selling first, so its account is never forgotten
 * here by accident.
 */
export let houses = async (req: Request, env: Selling): Promise<Response> => {
  let at = await platformOwner(req, env, 'the house is set')
  if (at instanceof Response) return at
  let { dir, who } = at
  let asked = req.method == 'POST'
    ? await req.formData()
    : new URL(req.url).searchParams
  let slug = String(asked.get('space') ?? '')
  let space = slug ? await dir.space(slug) : null
  if (!space) return json(404, 'no_space', `no space ${slug || '(none)'}`)
  if (req.method == 'POST') {
    let house = asked.get('house')
    if (house != 'true' && house != 'false') {
      return json(400, 'bad_house', 'house is true or false')
    }
    if (space.seller?.account) {
      return json(
        409,
        'selling',
        `${space.slug} sells through its own account; stop selling first`,
      )
    }
    if ((house == 'true') != !!space.seller?.house) {
      await env.stamp({
        entities: [{
          entity: { eid: space.eid },
          seller: house == 'true'
            ? { via: env.via, house: true, ready: true, submitted: true }
            : null,
        }],
      }, { actor: { by: who.actor ?? who.person!, via: who.via } })
    }
    return Response.json({ space: space.slug, house: house == 'true' })
  }
  if (req.method != 'GET') {
    return json(405, 'method_not_allowed', 'get the house, or post one')
  }
  return Response.json({ space: space.slug, house: !!space.seller?.house })
}
