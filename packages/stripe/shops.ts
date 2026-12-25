// What Stripe lends a party selling on an account of its own, as @yaks/host's
// `Shops`: a Connect account opened once, finished through Stripe's hosted
// onboarding, Checkout Sessions on it that the platform takes an application
// fee from, in payment mode or in subscription mode, the subscriptions those
// start, read and cancelled at their period's end, and the events Stripe
// posts about it read into the host's words (`shopped`, which ./doors.ts
// hears them with).
//
// Direct charges throughout, the "charge merchants directly" model. The
// connected account is the merchant: the charge is on their books, Stripe's
// processing fee comes out of their money, the customer's statement says their
// name, and a refund or a dispute is theirs to answer and theirs to pay. The
// platform acts on their account with its own key, one `Stripe-Account` header
// (./mod.ts `ask`), and names an `application_fee_amount` Stripe moves to it
// out of the same payment.
//
// A seller who already has a Stripe account connects it instead, through
// Connect's OAuth for Standard accounts (docs.stripe.com/connect/oauth-standard-accounts):
// Stripe's page asks them to sign in and allow the platform, and hands them
// back with a code the platform trades for the account's id. Stripe calls
// OAuth not recommended for new platforms because Account Links onboard an
// account the platform makes; it remains the one way to connect an account
// that already exists. The account is theirs, not the platform's to
// control, so its details are changed in their own dashboard, and the same
// direct charges and application fee apply to it.
//
// The house sells on the platform's own account instead (@yaks/host/payments
// `Seller`), named '' wherever an account is: the same calls with no
// `Stripe-Account` header, so the charge is the platform's, Stripe's fees come
// out of the platform's balance (and its fee credit), and no application fee
// is named, since Stripe takes none from an account for itself. Managed
// Payments, on by default on the platform's account for its plans, is turned
// off for these: it sells digital goods as merchant of record, and the house
// sells printed books as itself. The card statement reads the platform's
// prefix and the seller's name after it (`YAKS.APP* PRINTBOUND`). Its events
// arrive at the platform's own endpoint, which `housed` tells from the
// platform's own plans.
//
// v1 throughout, deliberately: `POST /v1/accounts` with controller properties,
// and the v1 event names. There is a v2 Accounts API with its own thin
// `v2.core.*` events; mixing the two would mean a reader of one set of names
// and a dashboard ticking the other, which is a webhook that silently does
// nothing.
import type {
  Billed,
  Costs,
  DeliveryEstimate as Estimate,
  Paid,
  Sale,
  Seller,
  Settled,
  Shopped,
  Shops,
  Tags,
} from '@yaks/host/payments'
import { sole } from './checkout.ts'
import { ask, found, idOf, type Keyed, list, minimum } from './mod.ts'
import { refund, refundedOf } from './refunds.ts'
import { shopPortal } from './shop-portal.ts'
import { cancelTerm, termAt } from './shop-term.ts'

/** The slice of a Stripe account read here. Optional throughout: the shape is
 * Stripe's to move, and a field that went missing must leave a readable row
 * rather than a throw in the middle of somebody's onboarding. */
export type Account = {
  id?: string
  charges_enabled?: boolean
  details_submitted?: boolean
  payouts_enabled?: boolean
  /** each capability's status by name: `us_bank_account_ach_payments` is
   * ACH Direct Debit, `active` once the account turned it on and may */
  capabilities?: Record<string, string>
  /** `is_controller` true for an account the platform made; unset for one
   * a seller connected */
  controller?: { is_controller?: boolean }
  /** what Stripe is waiting for, by its own names for the fields
   * (`company.tax_id`): `past_due` stops payments now, `currently_due` will */
  requirements?: { currently_due?: string[]; past_due?: string[] }
}

/** Stripe's host for Connect's OAuth, and where a seller whose account the
 * platform does not control changes its details: their own dashboard. */
export let CONNECT = 'https://connect.stripe.com'
export let DASHBOARD = 'https://dashboard.stripe.com/'

/** What the shops are lent: the key and clock, and the platform's Connect
 * `client_id` (ca_…), which a seller connects an account they already have
 * through; without one they can only open a new one. */
export type Options = Keyed & {
  client?: string
  publishableKey?: string
  walletKey?: string
}

/// authorizeAt('ca_1', 's1', 'https://yaks.app/selling/callback') -> 'https://connect.stripe.com/oauth/authorize?response_type=code&client_id=ca_1&scope=read_write&state=s1&redirect_uri=https%3A%2F%2Fyaks.app%2Fselling%2Fcallback'
/** The address of Stripe's page where a seller connects an account they
 * already have. `read_write` is the only scope a platform may ask for, and
 * `redirect_uri` must be one listed in the platform's OAuth settings. */
export let authorizeAt = (client: string, state: string, back: string) =>
  `${CONNECT}/oauth/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: client,
    scope: 'read_write',
    state,
    redirect_uri: back,
  })}`

type ShippingDetails = {
  name?: string | null
  address?: {
    line1?: string | null
    line2?: string | null
    city?: string | null
    state?: string | null
    postal_code?: string | null
    country?: string | null
  } | null
}

/** The slice of a completed Checkout Session read here. */
export type Session = {
  id?: string
  payment_intent?: string | { id?: string; status?: string } | null
  payment_status?: string
  status?: string
  amount_total?: number
  currency?: string
  customer?: string | { id?: string } | null
  customer_email?: string | null
  customer_details?: {
    email?: string | null
    name?: string | null
    phone?: string | null
  } | null
  collected_information?: { shipping_details?: ShippingDetails | null } | null
  shipping_details?: ShippingDetails | null
  shipping_cost?: {
    amount_total?: number
    shipping_rate?: string | { metadata?: Tags } | null
  } | null
  metadata?: Record<string, string>
  /** the one it started, in subscription mode */
  subscription?: string | { id?: string } | null
}

/** The slice of a charge, or of a dispute about one, read here. */
export type Charge = {
  id?: string
  /** a dispute's charge */
  charge?: string | { id?: string }
  payment_intent?: string | { id?: string }
  metadata?: Record<string, string>
  refunded?: boolean
  amount?: number
  amount_refunded?: number
  application_fee?: string | { id?: string }
  status?: string
}

/**
 * The account asked for, as the form fields of `POST /v1/accounts`.
 *
 * The controller properties are the whole model. "Charge merchants directly"
 * is these four answers, and each is a sentence about who is responsible for
 * what. They are also, all four, Stripe's own defaults, the combination it
 * documents as the Standard mapping
 * (docs.stripe.com/connect/migrate-to-controller-properties). They are written
 * out anyway, because a liability decision that four omitted parameters happen
 * to make is a liability decision nobody can read, and a default Stripe moves
 * one day would move it silently.
 *
 *   `controller[fees][payer] = account`
 *       the connected account pays Stripe's processing fee, out of its own
 *       money, on its own charge. Not the platform: it is not reselling
 *       payments.
 *   `controller[losses][payments] = stripe`
 *       Stripe, not the platform, carries the negative balance when a dispute
 *       is lost. There is no `account` value here and the value is not a
 *       mistake: `stripe` is what "the platform is not liable" is called, and
 *       the merchant is still the one whose charge is reversed.
 *   `controller[stripe_dashboard][type] = full`
 *       the seller gets the whole Stripe Dashboard, their own account, where
 *       they read their payments, answer their disputes and manage their
 *       payouts. `express` is the cut-down one, and Stripe refuses it beside
 *       `fees.payer = account`: an Express dashboard is for a platform that
 *       pays the fees and carries the losses, which is the opposite of this.
 *   `controller[requirement_collection] = stripe`
 *       Stripe collects and re-collects the identity requirements, through the
 *       Account Link below. The platform never sees, stores or forwards a
 *       seller's identity documents, which is exactly the property that lets
 *       this integration exist without it becoming a KYC operator.
 *
 * No `capabilities`, deliberately. Stripe requires them only where the account
 * has no Stripe-hosted dashboard; with `full` the payment capabilities are
 * requested automatically for the account's country, and the seller manages
 * them themselves. `transfers` in particular would be wrong: that is the
 * capability a destination charge needs, and a direct charge never transfers.
 *
 * No `type` either. It is deprecated in favour of exactly these four
 * properties, and the two ways of saying one thing are not passed together.
 *
 * `metadata` carries the tags, so an account read back out of Stripe's
 * dashboard says whose it is without a lookup.
 */
export let account = (who: { email?: string; tags: Tags }) => ({
  controller: {
    fees: { payer: 'account' },
    losses: { payments: 'stripe' },
    stripe_dashboard: { type: 'full' },
    requirement_collection: 'stripe',
  },
  ...(who.email ? { email: who.email } : {}),
  metadata: who.tags,
})

/** The onboarding link, as the form fields of `POST /v1/account_links`.
 *
 * `account_onboarding` and never `account_update`: Stripe refuses an update
 * link for an account that has its own dashboard, and these all do. A seller
 * changing their details later does it in their own Stripe Dashboard, which is
 * the whole point of giving them one.
 *
 * `return_url` is where Stripe sends them when they finish, and `refresh_url`
 * where it sends them when the link is spent: an Account Link is single-use
 * and expires in about five minutes, since it is an authenticated door into
 * somebody's identity form. Stripe's own instruction for `refresh_url` is
 * "generate a new account link with the same parameters, then redirect", which
 * is asking for onboarding again, so both are `back`. */
export let link = (account: string, back: string) => ({
  account,
  type: 'account_onboarding',
  return_url: back,
  refresh_url: back,
})

/** A Stripe account as a seller: `charges_enabled` is `ready`,
 * `details_submitted` is `submitted`, and an active ACH Direct Debit
 * capability is `bankDebit`.
 *
 * A missing field reads false rather than "unchanged". Stripe sends the whole
 * account object on every `account.updated`, so an absent flag is an absent
 * capability, and a reader that treated it as unchanged would leave a seller
 * marked ready after Stripe stopped them. */
export let sellerOf = (a: Account): Seller => ({
  account: String(a.id ?? ''),
  ready: !!a.charges_enabled,
  submitted: !!a.details_submitted,
  bankDebit: a.capabilities?.us_bank_account_ach_payments == 'active',
  due: dueOf([
    ...a.requirements?.past_due ?? [],
    ...a.requirements?.currently_due ?? [],
  ]),
})

// What each of Stripe's names for a field is, to the person filling in its
// form: the thing it is about, and the detail of that thing, in the order of
// Stripe's form, each more particular name before the one it falls under.
let FIELDS: [name: string, about: string, detail?: string][] = [
  ['business_profile.mcc', 'The kind of business'],
  ['business_profile.product_description', 'What it sells, or its website'],
  ['business_profile.url', 'What it sells, or its website'],
  ['business_profile.support_phone', 'A phone number for customers'],
  ['business_profile', 'More about the business'],
  ['business_type', 'The kind of business'],
  ['company.name', 'The organization’s', 'legal name'],
  ['company.address', 'The organization’s', 'address'],
  ['company.phone', 'The organization’s', 'phone number'],
  ['company.tax_id', 'The organization’s', 'tax ID (EIN)'],
  ['company', 'The organization’s', 'other details'],
  ['representative.first_name', 'The representative’s', 'name'],
  ['representative.last_name', 'The representative’s', 'name'],
  ['representative.dob', 'The representative’s', 'date of birth'],
  ['representative.address', 'The representative’s', 'home address'],
  ['representative.phone', 'The representative’s', 'phone number'],
  ['representative.email', 'The representative’s', 'email'],
  ['representative.relationship', 'The representative’s', 'job title'],
  ['representative.ssn_last_4', 'The representative’s', 'last 4 of SSN'],
  ['representative.id_number', 'The representative’s', 'SSN'],
  ['representative.verification', 'The representative’s', 'photo ID'],
  ['representative', 'The representative’s', 'other details'],
  ['individual.first_name', 'Your', 'name'],
  ['individual.last_name', 'Your', 'name'],
  ['individual.dob', 'Your', 'date of birth'],
  ['individual.address', 'Your', 'home address'],
  ['individual.phone', 'Your', 'phone number'],
  ['individual.email', 'Your', 'email'],
  ['individual.ssn_last_4', 'Your', 'last 4 of SSN'],
  ['individual.id_number', 'Your', 'SSN'],
  ['individual.verification', 'Your', 'photo ID'],
  ['individual', 'Your', 'other details'],
  ['owners', 'Who owns it'],
  ['directors', 'Who directs it'],
  ['executives', 'Who runs it'],
  ['external_account', 'A bank account for payouts'],
  [
    'settings.payments.statement_descriptor',
    'The name on customers’ card statements',
  ],
  ['settings', 'More settings'],
  ['tos_acceptance', 'Agreement to Stripe’s terms'],
]

/// dueOf(['company.tax_id', 'company.name', 'external_account']) -> ['The organization’s legal name and tax ID (EIN)', 'A bank account for payouts']
/// dueOf(['representative.dob.day', 'representative.dob.year', 'representative.first_name']) -> ['The representative’s name and date of birth']
/// dueOf(['tos_acceptance.date', 'tos_acceptance.ip', 'something.new']) -> ['Agreement to Stripe’s terms', 'Other details Stripe asks for']
/// dueOf(['person_1Uk.ssn_last_4', 'person_1Uk.first_name']) -> ['The representative’s name and last 4 of SSN']
/// dueOf([]) -> []
/** What Stripe is waiting for, from its names for the fields, in plain words:
 * one item for each thing, its details said together, in the order of
 * Stripe's own form. A name Stripe adds that this does not know yet still
 * says something is due. */
export let dueOf = (names: string[]): string[] => {
  let said = new Map<string, string[]>()
  for (let i of [...new Set(names)].map(field).sort((a, b) => a - b)) {
    let [, about, detail] = FIELDS[i] ?? ['', 'Other details Stripe asks for']
    let details = said.get(about) ?? []
    if (detail && !details.includes(detail)) details.push(detail)
    said.set(about, details)
  }
  return [...said].map(([about, details]) =>
    details.length ? `${about} ${listed(details)}` : about
  )
}

// Where a name sits in FIELDS: the first, so the most particular, it is or
// falls under, else past the end. A person Stripe names by its own id
// (`person_1Uk….dob.day`) is the one representing the account.
let field = (name: string) => {
  let named = name.replace(/^person_[^.]+\./, 'representative.')
  let i = FIELDS.findIndex(([f]) => named == f || named.startsWith(`${f}.`))
  return i < 0 ? FIELDS.length : i
}

// Words said in a row: "a", "a and b", "a, b and c".
let listed = (words: string[]) =>
  words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`

/** What Stripe charges a seller in the United States, from its pricing page
 * (stripe.com/pricing) and help pages, read 2026-11-23: 2.9% + 30¢ a
 * domestic card payment, 1.5% more for an international card, a $15 dispute
 * fee returned on a won dispute, processing fees kept on a refund
 * (support.stripe.com/questions/understanding-fees-for-refunded-payments),
 * and payouts on a two-day rolling schedule after a first payout about seven
 * days after the first payment
 * (support.stripe.com/questions/delay-for-first-payout-for-connected-accounts).
 * The account pays them itself (`fees.payer = account`, {@link account}),
 * so these are the seller's costs, as published, and change when Stripe's
 * pricing does. */
export let COSTS: Costs = {
  card: { bps: 290, cents: 30 },
  bankDebit: { bps: 80, cap: 500 },
  recurring: 70,
  abroad: 150,
  dispute: 1500,
  refunded: false,
  payout: { days: 2, first: 7 },
  country: 'US',
  pricing: 'https://stripe.com/pricing',
}

/** The longest metadata value Stripe keeps, in characters: the most one
 * tag carries ({@link Shops.tag}). */
export let TAG = 500

/** A return address as Stripe reads it. `{CHECKOUT_SESSION_ID}` is a literal
 * Stripe substitutes the session id for on the way back, and the host hands
 * over an address `URL` wrote, which percent-encodes braces in a query:
 * `%7BCHECKOUT_SESSION_ID%7D` is a string Stripe does not recognise, so the
 * buyer would land on a page that never learns which order it is about. The
 * braces come back, and only those two characters. */
export let back = (url: string): string =>
  url.replaceAll('%7B', '{').replaceAll('%7D', '}')

/// cut({ lines: [{ name: 'Tee', cents: 999, qty: 1 }], bps: 250 }) -> 24
/// cut({ lines: [{ name: 'Tee', cents: 100, qty: 1 }], bps: 20_000 }) -> 100
/** The platform's cut of a sale paid once, in its smallest unit: the rate of
 * its whole total, shipping included, rounded down, and never more than the
 * sale. */
export let cut = (sale: Pick<Sale, 'lines' | 'shipping' | 'bps'>): number => {
  let total = sale.lines.reduce((n, l) => n + l.cents * l.qty, 0) +
    (sale.shipping?.cents ?? 0)
  return Math.min(
    total,
    Math.max(0, Math.floor(total * (sale.bps || 0) / 10_000)),
  )
}

// A rate's delivery estimate is in calendar days, which Checkout shows beside
// it as its own estimate.
let shippingRate = (
  currency: string,
  rate: { id?: string; name: string; cents: number; estimate?: Estimate },
) => ({
  shipping_rate_data: {
    type: 'fixed_amount',
    display_name: rate.name,
    fixed_amount: { amount: rate.cents, currency },
    ...(rate.estimate
      ? {
        delivery_estimate: {
          minimum: { unit: 'day', value: rate.estimate.minimum },
          maximum: { unit: 'day', value: rate.estimate.maximum },
        },
      }
      : {}),
    ...(rate.id ? { metadata: { level: rate.id } } : {}),
  },
})

let shippingTerms = (sale: Sale) =>
  sale.shippingOptions?.length
    ? {
      shipping_address_collection: { allowed_countries: ['US'] },
      phone_number_collection: { enabled: true },
      shipping_options: sale.shippingOptions.map((rate) =>
        shippingRate(sale.currency, rate)
      ),
    }
    : sale.shipping
    ? { shipping_options: [shippingRate(sale.currency, sale.shipping)] }
    : {}

// The payment a sale paid once makes. `application_fee_amount` is the
// platform's cut, and this is the only place Stripe takes one for a payment
// Checkout Session: there is no top-level parameter. It is left out entirely
// when it is zero, since Stripe requires a positive amount, so a fee of
// nothing has to be no fee rather than a fee of 0.
//
// The tags are copied onto it, which is not redundancy: a refund arrives as a
// `charge.refunded`, whose object inherits the PaymentIntent's metadata and
// knows nothing of the session, so without them the refund of a sale could
// not be told whose it was.
let once = (sale: Sale, house: boolean) => {
  let fee = house ? 0 : cut(sale)
  let suffix = descriptor(
    sale.statementSuffix ?? (house ? sale.descriptor ?? '' : ''),
  )
  return {
    ...(house ? { managed_payments: { enabled: false } } : {}),
    ...shippingTerms(sale),
    payment_intent_data: {
      ...(fee > 0 ? { application_fee_amount: fee } : {}),
      ...(suffix ? { statement_descriptor_suffix: suffix } : {}),
      ...(sale.description ? { description: sale.description } : {}),
      metadata: house ? marked(sale.tags) : sale.tags,
      ...(sale.destination ? { shipping: sale.destination } : {}),
    },
  }
}

// The subscription a renewing sale makes. Its fee is a percent of every
// invoice, since an amount would be taken from the first payment alone, and a
// rate in whole basis points is a percent with the two decimal places Stripe
// takes. The tags ride the subscription, which every `customer.subscription.*`
// event carries back, and which an invoice's payment does not inherit.
let renewing = (sale: Sale) => ({
  subscription_data: {
    ...(sale.bps > 0
      ? { application_fee_percent: Math.min(100, sale.bps / 100) }
      : {}),
    ...(sale.description ? { description: sale.description } : {}),
    metadata: sale.tags,
  },
})

/// descriptor('PrintBound') -> 'PRINTBOUND'
/// descriptor('Crayon "Bloom" <Books>') -> 'CRAYON BLOOM BOOKS'
/// descriptor('1234') -> ''
/** A seller's name as a statement descriptor suffix: upper case, without the
 * characters Stripe refuses there (`<>\'"*`), at most 22 characters, and ''
 * where no letter is left, which Stripe requires one of. Stripe itself cuts
 * the suffix to what fits after the account's prefix. */
export let descriptor = (name: string): string => {
  let out = name.toUpperCase().replace(/[<>\\'"*]/g, '').replace(/\s+/g, ' ')
    .trim().slice(0, 22).trim()
  return /\p{L}/u.test(out) ? out : ''
}

/** The metadata key a house sale's objects carry, which tells its events on
 * the platform's own account from the platform's plans (`housed`). */
export let HOUSE = 'house'

let marked = (tags: Tags): Tags => ({ ...tags, [HOUSE]: 'true' })

/**
 * The Checkout Session, as the form fields of `POST /v1/checkout/sessions`,
 * made on the seller's account (the `Stripe-Account` header `checkout` adds),
 * or on the platform's own for the house: in payment mode for a sale paid
 * once, and in subscription mode for one that says how often it renews, where
 * every line recurs at that interval.
 *
 * The tags ride `metadata`, and the payment or the subscription it makes as
 * well, with the house's mark on a house sale. Lines go out as inline
 * `price_data`, numbered as Stripe's form encoding numbers a list.
 */
export let session = (
  sale: Sale,
  house = false,
  embedded = false,
): Record<string, unknown> => ({
  mode: sale.per ? 'subscription' : 'payment',
  ...(sale.bankDebit && embedded && !house
    ? {
      payment_method_types: ['card', 'link', 'us_bank_account'],
      payment_method_options: {
        us_bank_account: { verification_method: 'instant' },
      },
      adaptive_pricing: { enabled: false },
    }
    : sale.cardOnly || sale.shippingOptions?.length
    ? { payment_method_types: ['card'], adaptive_pricing: { enabled: false } }
    : {}),
  ...(sale.expires
    ? { expires_at: Math.floor(Date.parse(sale.expires) / 1000) }
    : {}),
  line_items: Object.fromEntries(sale.lines.map((l, i) => [i, {
    price_data: {
      currency: sale.currency,
      product_data: {
        name: l.name,
        ...(l.description ? { description: l.description } : {}),
      },
      unit_amount: l.cents,
      ...(sale.per ? { recurring: { interval: sale.per } } : {}),
    },
    quantity: l.qty,
  }])),
  ...(embedded
    ? {
      ui_mode: 'elements',
      return_url: back(sale.done),
      name_collection: { individual: { enabled: true } },
    }
    : { success_url: back(sale.done), cancel_url: back(sale.cancel) }),
  // The house's page would head itself yaks.app: the buyer is paying the
  // seller, so it heads itself with their name (a page in elements is the
  // seller's own, and takes no branding).
  ...(house && !embedded && sale.descriptor
    ? { branding_settings: { display_name: sale.descriptor } }
    : {}),
  ...(sale.email ? { customer_email: sale.email } : {}),
  metadata: house ? marked(sale.tags) : sale.tags,
  ...(sale.per ? renewing(sale) : once(sale, house)),
})

let collectsShipping = (tags: Tags | undefined) =>
  tags?.collect_shipping === 'true'

let deliveryOf = (o: Session): Paid['delivery'] => {
  if (o.payment_status !== 'paid' || !collectsShipping(o.metadata)) return
  let details = o.collected_information?.shipping_details ?? o.shipping_details
  let rate = o.shipping_cost?.shipping_rate
  let level = typeof rate == 'object' ? rate?.metadata?.level : undefined
  let cents = o.shipping_cost?.amount_total
  let name = details?.name, a = details?.address
  if (
    !name || !a?.line1 || !a.city || !a.postal_code || !a.country || !level ||
    cents == null || !Number.isSafeInteger(cents) || cents < 0
  ) return
  return {
    level,
    cents,
    destination: {
      name,
      ...(o.customer_details?.phone ? { phone: o.customer_details.phone } : {}),
      address: {
        line1: a.line1,
        ...(a.line2 ? { line2: a.line2 } : {}),
        city: a.city,
        ...(a.state ? { state: a.state } : {}),
        postal_code: a.postal_code,
        country: a.country,
      },
    },
  }
}

/** A completed session as the sale it made. The buyer's address is
 * `customer_details.email` and only falls back to `customer_email`: the
 * second is the prefill the checkout started with, and the person may have
 * typed a different one on Stripe's page. `payment_status` is the gate and
 * `status` is not: a session can be `complete` with a payment still
 * processing (a bank debit, say), and `paid` is the word Stripe documents as
 * "the funds are available". */
export let paidOf = (o: Session): Paid => {
  let delivery = deliveryOf(o)
  return {
    ...(o.currency ? { currency: o.currency } : {}),
    paid: o.payment_status == 'paid',
    ...(o.status == 'expired' ? { expired: true } : {}),
    ...(o.status == 'complete' && o.payment_status == 'unpaid'
      ? (typeof o.payment_intent == 'object' &&
          ['requires_payment_method', 'canceled'].includes(
            o.payment_intent?.status ?? '',
          ))
        ? { failed: true }
        : { processing: true }
      : {}),
    status: String(o.payment_status ?? ''),
    checkout: String(o.id ?? ''),
    payment: idOf(o.payment_intent),
    ...(idOf(o.subscription) ? { subscription: idOf(o.subscription) } : {}),
    ...(idOf(o.subscription) && idOf(o.customer)
      ? { payer: idOf(o.customer) }
      : {}),
    total: Math.max(0, Math.floor(Number(o.amount_total ?? 0))),
    email: String(o.customer_details?.email || o.customer_email || ''),
    ...(o.customer_details?.name ? { name: o.customer_details.name } : {}),
    ...(delivery ? { delivery } : {}),
    tags: { ...o.metadata },
  }
}

let paidSession = async (
  at: Keyed,
  account: string,
  checkout: string,
): Promise<Paid | null> => {
  let expand = '?expand[]=payment_intent&expand[]=shipping_cost.shipping_rate'
  let path = '/v1/checkout/sessions/' + encodeURIComponent(checkout)
  let row = await found(at, path + expand, account)
  return row && paidOf(row as Session)
}

// Where an event moves a payment. A refund is whole only once the whole charge
// is (Stripe's `refunded`). A dispute is open until it closes: `lost` means
// the buyer's bank took the money back, and `won` or an inquiry closed without
// one (`warning_closed`) restores it. A dispute's other events (updated, funds
// withdrawn or reinstated) move nothing.
let settledBy = (type: string, o: Charge): Settled | null =>
  type == 'charge.refunded'
    ? o.refunded ? 'refunded' : 'partially_refunded'
    : type == 'charge.dispute.created'
    ? 'disputed'
    : type == 'charge.dispute.closed'
    ? o.status == 'lost' ? 'lost' : 'restored'
    : null

type Event = {
  type?: string
  created?: number
  livemode?: boolean
  account?: string
  data?: { object?: Record<string, unknown> }
}

// A checkout lives a day at most (`expires_at`), so one that can still be
// paid was made within the last day.
let payable = (now: number) => ({
  'created[gte]': String(Math.floor((now - 25 * 60 * 60_000) / 1000)),
})

let closeQuote = async (options: Options, on: string, quote: string) => {
  let closed = 0, paid = false
  for await (
    let session of list<Session & { id: string }>(
      options,
      '/v1/checkout/sessions',
      payable(options.clock?.now() ?? Date.now()),
      on || undefined,
    )
  ) {
    if (session.metadata?.quote != quote) continue
    if (session.payment_status == 'paid') paid = true
    else if (session.status == 'open') {
      await ask(
        options,
        `/v1/checkout/sessions/${encodeURIComponent(session.id)}/expire`,
        {},
        on || undefined,
      )
      closed++
    }
  }
  return { closed, paid }
}

/** Stripe's shops, every call made with `options` as they read at the
 * time. */
export let shops = (options: Options): Shops => {
  let mode = () =>
    /^(?:sk|rk)_test_/.test(options.key ?? '')
      ? 'test'
      : /^(?:sk|rk)_live_/.test(options.key ?? '')
      ? 'live'
      : undefined
  let elements = (account: string, row: Record<string, unknown>) => {
    let clientSecret = row.client_secret
    if (typeof clientSecret != 'string' || !clientSecret) return null
    return {
      clientSecret,
      publishableKey: options.publishableKey!,
      ...(row.id ? { id: String(row.id) } : {}),
      ...(account ? { account } : {}),
    }
  }
  let embedded = () =>
    !!mode() &&
    options.publishableKey?.startsWith(`pk_${mode()}_`) === true
  let domains = new Map<string, Promise<void>>()
  let walletDomain = async (on: string, domain: string, key: string) => {
    let credentials = {
      key,
      clock: options.clock,
      observe: options.observe,
      fetch: options.fetch,
    }
    let path = '/v1/payment_method_domains'
    let listed = await ask(
      credentials,
      `${path}?${new URLSearchParams({ domain_name: domain })}`,
      undefined,
      on,
    )
    let [held] = listed.data as { id: string; enabled: boolean }[]
    if (!held) {
      await ask(
        credentials,
        path,
        { domain_name: domain },
        on,
        'POST',
        `wallet|${on}|${domain}`,
      )
    }
  }
  // The address of what one POST made, which Stripe always answers with.
  let made = async (
    what: string,
    path: string,
    fields: Record<string, unknown>,
    on?: string,
    key?: string,
  ) => {
    let url = String(
      (await ask(options, path, fields, on, 'POST', key)).url ?? '',
    )
    if (!url) throw new Error(`stripe made ${what} with no url`)
    return url
  }
  return {
    on: () => !!options.key,
    costs: COSTS,
    minimum,
    mode,
    tag: TAG,
    open: async (who) => {
      let a = await ask(options, '/v1/accounts', account(who)) as Account
      if (!a.id) throw new Error('stripe made an account with no id')
      return sellerOf(a)
    },
    // An account the seller brought is not ours to onboard: Stripe makes no
    // Account Link for it, and its owner finishes in their own dashboard.
    onboarding: async (id, back) => {
      let a = await ask(options, `/v1/accounts/${encodeURIComponent(id)}`)
      return (a as Account).controller?.is_controller
        ? await made('an account link', '/v1/account_links', link(id, back))
        : DASHBOARD
    },
    authorize: (state, back) =>
      options.client ? authorizeAt(options.client, state, back) : null,
    // The code is good once, so the trade goes once (./mod.ts `ask`).
    authorized: async (code) => {
      let token = await ask(
        options,
        `${CONNECT}/oauth/token`,
        { grant_type: 'authorization_code', code },
      )
      let id = String(token.stripe_user_id ?? '')
      if (!id) throw new Error('stripe connected an account with no id')
      return sellerOf(
        await ask(options, `/v1/accounts/${encodeURIComponent(id)}`) as Account,
      )
    },
    // On the seller's account: that one header is the whole of what makes it
    // their charge rather than the platform's. The house's has none, and
    // sells nothing that renews: a subscription's events on the platform's
    // own account are read as the platform's plans.
    checkout: (on, sale) => {
      if (!on && sale.per) {
        throw new Error('the house sells nothing that renews')
      }
      if (sale.reference) {
        let now = options.clock?.now() ?? Date.now()
        return sole(options, {
          kind: 'sale',
          reference: sale.reference,
          among: payable(now),
          // Stripe may replay a key past the day a session lives, so an
          // attempt with none before it is named by its day.
          first: new Date(now).toISOString().slice(0, 10),
          on: on || undefined,
        }, session(sale, !on))
      }
      return made(
        'a checkout session',
        '/v1/checkout/sessions',
        session(sale, !on),
        on,
        sale.key,
      )
    },
    embedded: {
      on: embedded,
      checkout: async (on, sale) => {
        if (!embedded()) {
          throw new Error('stripe checkout publishable key unavailable')
        }
        if (!on && sale.per) {
          throw new Error('the house sells nothing that renews')
        }
        let made = await ask(
          options,
          '/v1/checkout/sessions',
          session(sale, !on, true),
          on,
          'POST',
          sale.key ? `elements|${sale.key}` : undefined,
        )
        let payment = elements(on, made)
        if (!payment) {
          throw new Error(
            'stripe made an in-page checkout without a client secret',
          )
        }
        return payment
      },
      resume: async (on, id) => {
        if (!embedded()) return null
        let held = await found(
          options,
          `/v1/checkout/sessions/${encodeURIComponent(id)}`,
          on,
        )
        return held?.status == 'open' ? elements(on, held) : null
      },
      walletDomain: (on, domain) => {
        let credential = options.walletKey
        if (!credential) return Promise.resolve()
        let key = JSON.stringify([mode(), on, domain])
        let held = domains.get(key)
        if (held) return held
        if (domains.size >= 256) domains.delete(domains.keys().next().value!)
        let registered = walletDomain(on, domain, credential).catch((error) => {
          domains.delete(key)
          throw error
        })
        domains.set(key, registered)
        return registered
      },
    },
    paid: (on, checkout) => paidSession(options, on, checkout),
    close: (on, quote) => closeQuote(options, on, quote),
    term: (on, id) => termAt(options, on, id),
    // `cancel_at_period_end` and not a delete: the buyer keeps what they paid
    // for, and Stripe ends it when the period does. Setting it twice is one
    // setting, so no request key holds it: one would replay a stale answer
    // to a cancel asked again after the seller undid the first.
    cancel: (on, id) => cancelTerm(options, on, id),
    refund: (on, request) => refund(options, on, request),
    portal: (on, payer, subscription, back, purpose) =>
      shopPortal(options, on, payer, subscription, back, purpose),
    refundFee: async (id, refunded, total) => {
      if (!total || !refunded) return
      let fee = await ask(
        options,
        `/v1/application_fees/${encodeURIComponent(id)}`,
      )
      let target = Math.floor(
        Number(fee.amount ?? 0) * Math.min(refunded, total) / total,
      )
      let amount = target - Number(fee.amount_refunded ?? 0)
      if (amount <= 0) return
      await ask(
        options,
        `/v1/application_fees/${encodeURIComponent(id)}/refunds`,
        { amount },
        undefined,
        'POST',
        `fee:${id}:${refunded}:${total}`,
      )
    },
  }
}

// A charge's payment and what it carries: a charge inherits its intent's
// metadata, and is read back on the seller's own account for a dispute, which
// carries none of its own.
let payment = (o: Charge) => {
  let id = idOf(o.payment_intent)
  return id
    ? {
      id,
      tags: { ...o.metadata },
      ...(o.amount != null ? { total: o.amount } : {}),
      ...(o.amount_refunded != null ? { refunded: o.amount_refunded } : {}),
      ...(idOf(o.application_fee) ? { fee: idOf(o.application_fee) } : {}),
    }
    : null
}

// The subscription an event moves the term of, '' where it names none, and
// null for an event about no subscription's term. A subscription's own events
// say it was made, renewed, cancelled or ended; an invoice paid is a period
// paid for, and names its subscription under `parent` since API
// 2025-03-31.basil and at its top level before (as ./plans.ts `changed`
// reads it). Every one is read again from Stripe when it is applied, so the
// order they arrive in leaves the latest word.
let subscribedBy = (type: string, o: Record<string, unknown>) => {
  if (type.startsWith('customer.subscription.')) {
    return idOf(o.id as string | undefined)
  }
  if (type != 'invoice.paid' && type != 'invoice.payment_failed') return null
  let parent = o.parent as
    | { subscription_details?: { subscription?: string | { id?: string } } }
    | undefined
  return idOf(
    (o.subscription as string | { id?: string } | undefined) ??
      parent?.subscription_details?.subscription,
  )
}

/** The slice of a paid invoice read here. */
export type Invoice = {
  id?: string
  customer?: string | { id?: string }
  customer_email?: string | null
  customer_name?: string | null
  amount_paid?: number
  created?: number
  status_transitions?: { paid_at?: number | null }
  parent?: { subscription_details?: { metadata?: Tags | null } }
  subscription_details?: { metadata?: Tags | null }
}

let invoiceTags = (o: Invoice): Tags =>
  o.parent?.subscription_details?.metadata ??
    o.subscription_details?.metadata ?? {}

/// billedOf({ id: 'in_1', customer: 'cus_1', amount_paid: 2500, created: 0, parent: { subscription_details: { metadata: { a: 'b' } } } }, 'sub_1') -> { id: 'in_1', subscription: 'sub_1', payer: 'cus_1', total: 2500, at: '1970-01-01T00:00:00.000Z', email: '', tags: { a: 'b' } }
/** A paid invoice as the period it paid. The subscription's metadata rides
 * the invoice under `parent` since API 2025-03-31.basil, and at its top
 * level before; the time is when it was paid, else when it was made. */
export let billedOf = (o: Invoice, subscription: string): Billed => ({
  id: String(o.id ?? ''),
  subscription,
  payer: idOf(o.customer),
  total: Number(o.amount_paid ?? 0),
  at: new Date(
    (o.status_transitions?.paid_at ?? o.created ?? 0) * 1000,
  ).toISOString(),
  email: o.customer_email ?? '',
  ...(o.customer_name ? { name: o.customer_name } : {}),
  tags: { ...invoiceTags(o) },
})

/** Whether a verified event Stripe posted about the platform's own account is
 * about a house sale, which `shopped` reads, rather than about the platform's
 * plans, which ./plans.ts `changed` reads: a checkout carrying the house's
 * mark, or a payment refunded or disputed. The platform's plans read neither
 * of the second, and a refund or dispute of one of theirs reads as a payment
 * the shops know nothing of. */
export let housed = (event: unknown): boolean => {
  let e = (event ?? {}) as Event
  let type = e.type ?? ''
  let tags = e.data?.object?.metadata as Tags | undefined
  return type == 'checkout.session.completed' ||
      type == 'checkout.session.async_payment_succeeded' &&
        collectsShipping(tags)
    ? tags?.[HOUSE] == 'true'
    : type == 'charge.refunded' || type.startsWith('charge.dispute.') ||
      type.startsWith('refund.')
}

/** Stripe posts shipping rate ids. Fetch the chosen rate's metadata only
 * after the webhook is verified and the marked sale is paid. */
export let withDelivery = async (
  options: Keyed,
  heard: Shopped,
): Promise<Shopped> => {
  if (heard.about !== 'sale') return heard
  let { account, sale } = heard
  if (!sale.paid || sale.delivery || !collectsShipping(sale.tags)) return heard
  let expanded = await paidSession(options, account, sale.checkout)
  if (!expanded?.paid || !expanded.delivery) {
    throw new Error(
      'Stripe did not return the paid checkout’s delivery details',
    )
  }
  return { ...heard, sale: { ...sale, delivery: expanded.delivery } }
}

/** A verified event Stripe posted to the Connect endpoint, read, with the
 * account it happened on: '' for one about a house sale, posted to the
 * platform's own endpoint. */
export let shopped = (options: Keyed) => (event: unknown): Shopped => {
  let e = (event ?? {}) as Event
  let type = e.type ?? ''
  let account = e.account ?? ''
  let o = e.data?.object ?? {}
  if (type == 'account.updated') {
    return { account, about: 'seller', seller: sellerOf(o as Account) }
  }
  if (type == 'account.application.deauthorized') {
    return { account, about: 'revoked' }
  }
  if (
    type == 'checkout.session.completed' ||
    type == 'checkout.session.async_payment_succeeded' ||
    type == 'checkout.session.async_payment_failed' ||
    type == 'checkout.session.expired' &&
      (o.metadata as Tags | undefined)?.fundraiser
  ) {
    let sale = paidOf(o as Session)
    if (type == 'checkout.session.async_payment_failed') {
      sale.failed = true
      delete sale.processing
    }
    if (sale.tags.fund && e.created && typeof e.livemode == 'boolean') {
      sale.gift = {
        at: new Date(e.created * 1000).toISOString(),
        live: e.livemode,
      }
    }
    return { account, about: 'sale', sale }
  }
  let renewed = subscribedBy(type, o)
  if (renewed != null) {
    let invoice =
      type == 'invoice.paid' && renewed && o.paid_out_of_band !== true
        ? { ...billedOf(o as Invoice, renewed), live: e.livemode }
        : undefined
    return {
      account,
      about: 'term',
      subscription: renewed,
      tags: type.startsWith('customer.subscription.')
        ? (o.metadata as Tags | undefined) ?? {}
        : invoiceTags(o as Invoice),
      term: async () =>
        renewed ? await termAt(options, account, renewed) : null,
      ...(invoice ? { invoice } : {}),
    }
  }
  if (
    type == 'refund.created' || type == 'refund.updated' ||
    type == 'refund.failed'
  ) {
    return { account, about: 'refund', refund: refundedOf(o) }
  }
  let c = o as Charge
  let to = settledBy(type, c)
  if (!to) return { account, about: 'other' }
  return {
    account,
    about: 'payment',
    to,
    payment: async () => {
      if (type == 'charge.refunded') return payment(c)
      let charge = idOf(c.charge)
      if (!charge) return null
      return payment(
        await ask(
          options,
          `/v1/charges/${encodeURIComponent(charge)}`,
          undefined,
          account,
        ) as Charge,
      )
    },
  }
}
