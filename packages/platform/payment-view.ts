/**
 * A space's Selling and Billing pages (`/manage/<space>/selling`,
 * `/manage/<space>/billing`), drawn from rows (./payment-rows.ts): the
 * space's plan card, where it stands with selling, whom it is billed to, its
 * month against its allowances, and on Selling the apps that may sell
 * (./side-rows.ts). The server draws them for the first paint, and the
 * browser draws them again as the rows move (./payment-browser.ts), which is
 * also where their buttons write.
 *
 * Every number is read where it is set: the platform's fee from the
 * directory, the plan's price from ./plans.ts, the provider's own fees from
 * what it publishes (@yaks/host/payments `Costs`), and the $20 sale is worked
 * from those (./fee.ts `kept`).
 *
 * @module
 */
import { createElement as h, Fragment, type ReactNode as Kids } from 'react'
import {
  Button,
  Card,
  Field,
  Form,
  Loading,
  More,
  Plan,
  Plans,
  Rows,
  Section,
  Stack,
  Table,
} from '@yaks/ui/parts'
import { day } from '@yaks/ui/relative'
import { size } from '@yaks/fp'
import type { Costs } from '@yaks/host/payments'
import { possessive } from '@yaks/text'
import type { Donations } from './donation-loans.ts'
import { spacePick } from './space-pick.ts'
import { type Host, spaceHost, url } from './host.ts'
import { kept, rate } from './fee.ts'
import { extraPrice } from './plans.ts'
import { buildingCredit, planFacts } from './plan-details.ts'
import {
  DOMAIN_RENEWAL,
  NAMES,
  paid,
  PLAN_SUPPORT,
  planName,
  type Tier,
  TIERS,
  WARN,
} from './plans.ts'
import {
  amount,
  type Interval,
  INTERVALS,
  perUnit,
  planAmount,
  planPrice,
} from './price.ts'
import { count, dollars } from '@yaks/text/money'
import {
  type Ceiling,
  FILE_PRICE_SAID,
  PAST_RATE_SAID,
  share,
} from './standing.ts'
import {
  heading,
  labeled,
  said,
  section,
  status,
  withFeedback,
} from './page-parts.ts'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import type {
  Allowances,
  Door,
  Payer,
  PlanCard,
  Selling,
  Want,
} from './payment-rows.ts'
import { managePath } from './routes.ts'
import type { Bundle } from '@yaks/graph'
import {
  allowancesOf,
  missingParts,
  payerOf,
  planOf,
  sellingOf,
} from './payment-rows.ts'

export let billingSections = {
  plan: section(
    'plan',
    'Plan',
    'subscription upgrade invoice receipts overage storage',
  ),
  month: section(
    'this-month',
    'This month',
    'usage budget limits models voice',
  ),
}
export let sellingSections = {
  donations: section('donation-funds', 'Donation funds', 'giving'),
  products: section(
    'what-you-can-sell',
    'What you can sell',
    'products subscriptions payments',
  ),
}

/** What the page says beside the rows: whose it is, which page of which
 * space, the zone the space answers under, and what the page shows while a
 * button waits on the provider. */
export type PaymentView = {
  person: string
  view: 'selling' | 'billing'
  space: { eid: string; slug: string; title: string }
  apex: string
  loading?: string
}

/** The rows a page is drawn from. */
export type PaymentRows = {
  plan: PlanCard
  selling?: Selling
  payer?: Payer
  allowances?: Allowances
  missing?: string[]
}

/** What the rows of the space `space` a page graph holds draw; nothing until
 * its plan is in. */
export let paymentOf = (
  rows: Bundle[],
): PaymentRows | undefined => {
  let plan = planOf(rows)
  return plan && {
    plan,
    selling: sellingOf(rows),
    payer: payerOf(rows),
    allowances: allowancesOf(rows),
    missing: missingParts(rows),
  }
}

export let donationFunds = (content: Kids) =>
  h(
    Stack,
    {
      as: 'section',
      id: sellingSections.donations.id,
      'aria-labelledby': 'funds-title',
    },
    h('h2', { id: 'funds-title' }, sellingSections.donations.title),
    content,
  )

/** Where Selling's donation funds are read from once the page has painted
 * (./payment-browser.ts `fill`). Each fund lives in its app's own store, so
 * reading them asks every app, and the page does not wait for that. */
export let FUNDS_FROM = 'data-funds-from'

/** Selling's donation funds while they are read from `from`. */
export let fundsLater = (from: string): Kids =>
  h(
    'div',
    { [FUNDS_FROM]: from },
    h(Loading, { state: 'donation funds' }, 'Loading donation funds…'),
    h(ErrorNotice, null),
  )

/** The page `view` says, drawn from `rows`. */
export let paymentView = (
  view: PaymentView,
  rows: PaymentRows,
  period?: Interval,
): Kids => [
  h(ErrorNotice, { 'data-payment-status': '' }),
  ...rows.missing?.map((message) =>
    h('p', { role: 'status', key: message }, message)
  ) ?? [],
  view.view == 'selling' ? sellingPage(view, rows) : [
    planCard(view, rows.plan, rows.payer, period),
    rows.allowances ? allowances(view, rows.allowances) : null,
  ],
]

let hostOf = (view: PaymentView): Host => ({ APEX: view.apex })

// A button that leaves for the provider's page (./payment-browser.ts).
let doorProps = (door: Door, want?: Want) => ({
  type: 'button',
  className: 'Bill_Go',
  'data-door': door,
  'data-plan': want?.tier,
  'data-per': want?.per,
})

let leaving = (
  door: Door,
  label: string,
  want?: Want & { space?: string },
  quiet = false,
) =>
  h(Button, {
    ...doorProps(door, want),
    mod: quiet ? 'quiet' : door != 'portal' && 'go',
    'aria-label': want?.space ? `${label} for ${want.space}` : undefined,
  }, label)

// A space waiting on its first invoice cannot start a second subscription.
let canBuy = (plan: PlanCard) =>
  !plan.awaiting && !plan.invoicing &&
  (plan.trial ? !plan.subscribed : plan.tier == 'free' || !!plan.free)

let portal = () => leaving('portal', 'Manage billing')

let planAction = (plan: PlanCard, tier: Tier, per: Interval, space: string) => {
  if (tier != 'free' && canBuy(plan) && plan.sold[tier].includes(per)) {
    let verb = plan.free && tier == 'plus' ? 'Keep' : 'Get'
    return leaving('checkout', `${verb} ${planName(tier)}`, {
      tier,
      per,
      space,
    })
  }
  if (plan.known && tier == plan.tier) return portal()
  if (
    tier == 'pro' && plan.tier == 'plus' && plan.known && !canBuy(plan) &&
    !plan.awaiting && !plan.invoicing
  ) {
    return leaving('portal', `Switch to ${planName(tier)}`)
  }
  let label = tier == plan.tier ? 'Current plan' : 'Unavailable'
  if (tier == 'free' && plan.known && !plan.awaiting && !plan.invoicing) {
    label = 'Free after cancellation'
  }
  return h(Button, { type: 'button', disabled: true }, label)
}

// List prices are for comparing offers. An existing subscription is managed
// in the provider's portal, where its own rate and billing period are shown.
let offer = (plan: PlanCard, tier: Tier, per: Interval, space: string) => {
  let current = tier == plan.tier
  let action = planAction(plan, tier, per, space)
  let support = PLAN_SUPPORT[tier]
  let { ai, apps, visitors, data, files, emails } = planFacts(tier)
  let lines = [
    apps,
    data,
    files,
    emails,
    visitors,
    ai,
    support ? `Support by ${support}` : '',
    tier == 'plus'
      ? `${
        buildingCredit(tier)
      } of building credit on your first paid subscription`
      : tier == 'pro'
      ? `${
        buildingCredit(tier)
      } of building credit the first time a space takes this plan`
      : '',
  ].filter(Boolean)
  return h(
    Plan,
    { key: tier, id: `plan-${tier}`, mod: current && 'current' },
    h(
      Plan.Price,
      null,
      h(Plan.Label, null, NAMES[tier]),
      amount(planAmount(tier, per)),
      tier != 'free' ? [' ', h(Plan.Per, { key: 'per' }, `per ${per}`)] : null,
    ),
    h(
      Plan.Note,
      { as: 'div' },
      current && !action.props.disabled
        ? status('Current plan', 'positive')
        : null,
    ),
    h(Plan.List, null, lines.map((line) => h(Plan.Item, { key: line }, line))),
    h(
      Stack,
      null,
      action.props.disabled ? action : withFeedback(action),
      tier == 'pro' && plan.invoice && canBuy(plan)
        ? byInvoice(plan.invoice, per != 'year')
        : null,
    ),
  )
}

let savings = () => {
  let [least, most] = TIERS.filter(paid).map((tier) =>
    12 * planAmount(tier) - planAmount(tier, 'year')
  ).sort((a, b) => a - b)
  return least == most ? amount(least) : `${amount(least)}–${amount(most)}`
}

let periods = (per: Interval) =>
  h(
    Form.Line,
    { role: 'group', 'aria-label': 'Billing period' },
    ...INTERVALS.map((at) =>
      h(Button, {
        key: at,
        type: 'button',
        mod: at == per && 'go',
        'aria-pressed': at == per,
        'data-billing-period': at,
      }, at == 'month' ? 'Monthly' : `Yearly · save ${savings()}`)
    ),
  )

// Someone the provider has met can still read receipts after cancelling.
let planCard = (
  view: PaymentView,
  plan: PlanCard,
  payer?: Payer,
  period?: Interval,
) => {
  let env = hostOf(view)
  let host = spaceHost(env, view.space.slug)
  let space = view.space.title || host
  let sold = Object.values(plan.sold).flat()
  let per = period ??
    (canBuy(plan) && !sold.includes('month') && sold.includes('year')
      ? 'year'
      : 'month')
  return h(
    Card,
    {
      className: 'Bill',
      id: billingSections.plan.id,
      title: billingSections.plan.title,
    },
    plan.trial ? h('p', null, 'Trial until you subscribe') : null,
    plan.ends
      ? h(
        'p',
        null,
        `Your plan runs until ${
          day(plan.ends, 'UTC')
        } and then stops renewing.`,
      )
      : null,
    plan.through
      ? h('p', null, `Your plan runs through ${day(plan.through, 'UTC')}.`)
      : null,
    plan.free
      ? h(
        'p',
        null,
        `You have ${planName('plus')} free through ${
          day(plan.free, 'UTC')
        }. Subscribe to keep it after that. Nothing is charged before then.`,
      )
      : null,
    plan.invoicing && !plan.awaiting
      ? h(
        'p',
        { role: 'status' },
        plan.invoicing.message,
        plan.invoicing.state == 'failed'
          ? h('a', { href: 'mailto:hello@yaks.app' }, ' Email support')
          : null,
      )
      : null,
    periods(per),
    h(Plans, null, TIERS.map((tier) => offer(plan, tier, per, space))),
    h(Form.Hint, null, DOMAIN_RENEWAL),
    plan.awaiting
      ? h(
        Form.Hint,
        null,
        'The Pro plan starts when its invoice is paid. Manage billing shows the invoice.',
      )
      : null,
    plan.tier == 'free' && !plan.sold.pro.length
      ? h(
        Form.Hint,
        null,
        'The Pro plan is unavailable for online purchase. Email ',
        h('a', { href: 'mailto:hello@yaks.app' }, 'hello@yaks.app'),
        ' to arrange a Pro subscription.',
      )
      : null,
    h(Form.Hint, null, h('a', { href: url(env, '/pricing') }, 'Compare plans')),
    billedLine(plan, payer),
    plan.known && plan.free && canBuy(plan) && plan.sold.plus.includes(per)
      ? withFeedback(portal())
      : null,
    plan.overage ? overage(plan.overage, space) : null,
    plan.files ? files(plan.files, space) : null,
  )
}

// The plan card's invoice (T-163754): the Pro plan for a year, invoiced to
// the address typed here and paid by bank transfer or check. Nothing leaves
// for the provider's page: the invoice follows by email, and the plan starts
// when it is paid.
let byInvoice = (due: number, hidden: boolean) =>
  h(
    More,
    { mod: 'quiet', hidden },
    h(
      More.Summary,
      null,
      'Paying as an organization? Get a yearly invoice to pay by check or bank transfer.',
    ),
    h(
      More.Body,
      null,
      h(
        Form,
        { 'data-invoice': '' },
        labeled(
          'invoice-email',
          'Send the invoice to',
          h(Field, {
            id: 'invoice-email',
            placeholder: 'billing@example.org',
            name: 'email',
            type: 'email',
            autocomplete: 'email',
            required: true,
          }),
          `For an organization that pays by check or bank transfer: ${
            planName('pro')
          } for a year, ${
            planPrice('pro', 'year')
          }, due ${due} days after each invoice is sent. The plan starts when the first invoice is paid, and each year's invoice comes as the year turns.`,
        ),
        labeled(
          'invoice-name',
          'Made out to',
          h(Field, {
            id: 'invoice-name',
            placeholder: 'e.g. Oak Street Church',
            name: 'name',
            maxlength: 200,
            autocomplete: 'organization',
          }),
          'Your organization’s name, as the invoice should show it.',
        ),
        h(Button, { type: 'submit', mod: 'go' }, 'Send the invoice'),
        said(),
      ),
    ),
  )

// The plan card's use past the plan (T-7075): past its monthly budget a
// space spends by use, AI and stored files alike, billed on its plan's next
// invoice up to the hard cap its owner types here, which is $0 until they
// choose one. The card says what the month has cost so far and what it will
// likely come to. The cap joins the page's Save bar.
let overage = (o: NonNullable<PlanCard['overage']>, space: string) =>
  h(
    Form,
    { method: 'post', 'data-save': 'overage-cap' },
    labeled(
      'overage-cap',
      'Monthly cap on use past the plan',
      h(
        Form.Line,
        null,
        h(Field, {
          id: 'overage-cap',
          placeholder: 'e.g. 25',
          name: 'cap',
          type: 'number',
          min: 0,
          step: 1,
          inputmode: 'numeric',
          value: o.cap,
          required: true,
        }),
      ),
      [
        o.cap
          ? `Past its monthly budget, ${space}'s AI use and photos and files are billed by use on the plan's next invoice, at ${PAST_RATE_SAID}, never more than ${
            perUnit(dollars(o.cap), 'month')
          }. At the cap they stop growing and nothing is deleted.`
          : `With a cap, ${space}'s AI use and photos and files past its monthly budget are billed by use on the plan's next invoice, at ${PAST_RATE_SAID}, never more than the cap. It is $0 until you choose one, so nothing is billed past the plan.`,
        o.cap && o.billable
          ? `This month: ${dollars(o.drawn)} so far, likely ${
            dollars(o.likely)
          } by the end of it.`
          : null,
        o.cap && !o.billable
          ? `Nothing is spent past the plan while its payment is not up to date.`
          : null,
      ].filter(Boolean).join(' '),
    ),
  )

// The plan card's photos and files past the plan's allowance (T-7060): the
// GB more its owner types here, 0 until they choose, with the price and the
// most it costs a month said before anything is charged. It joins the page's
// Save bar.
let files = (f: NonNullable<PlanCard['files']>, space: string) =>
  h(
    Form,
    { method: 'post', 'data-save': 'files-extra' },
    labeled(
      'files-extra',
      'More photos and files, in GB',
      h(Field, {
        id: 'files-extra',
        placeholder: 'e.g. 100',
        name: 'gb',
        type: 'number',
        min: 0,
        step: 1,
        inputmode: 'numeric',
        value: f.extra,
        required: true,
      }),
      f.extra
        ? `${space} may hold ${f.extra} GB past its plan's ${
          size(f.allowance)
        } of photos and files, at ${FILE_PRICE_SAID} for what it holds past it: at most ${
          perUnit(dollars(extraPrice(f.extra)), 'month')
        }, paid from its AI use. Nothing past that is stored.`
        : `${space} holds up to ${
          size(f.allowance)
        } of photos and files. Choose how many GB more it may hold, at ${FILE_PRICE_SAID}, paid from its AI use only for what it holds past ${
          size(f.allowance)
        }.`,
    ),
  )

// Whom the plan is billed to, where the payment provider has met the space:
// the address its receipts go to, or, when the provider has no payer to say
// or couldn't be asked just now, only that it bills the space. A space the
// provider never met is billed to nobody.
let billedLine = (plan: PlanCard, payer?: Payer) => {
  if (!plan.known) {
    return plan.tier == 'free' ? h(Form.Hint, null, 'Nothing is billed.') : null
  }
  let through = plan.provider ? ` through ${plan.provider}` : ''
  return payer?.email || payer?.name
    ? h(
      'p',
      null,
      'Billed to ',
      h('b', null, payer.email || payer.name),
      payer.email && payer.name ? ` (${payer.name})` : '',
      `${through}. Manage billing changes the card, the address and who receives the receipts.`,
    )
    : h(
      'p',
      null,
      `Billed${through}. Manage billing shows the card and the receipts.`,
    )
}

// Each allowance as the Billing page names it, how its figures read, and what
// a person needs to know about counting it.
let ALLOWANCES: [Ceiling, string, (n: number) => string, string][] = [
  ['apps', 'Apps', count, ''],
  [
    'requests',
    'Request units',
    count,
    'Visitors are always served, past it too.',
  ],
  ['bytes', 'App data', size, ''],
  ['files', 'Photos and files', size, ''],
  ['emails', 'Emails', count, 'Sent and received.'],
  [
    'seconds',
    'Compute seconds',
    count,
    'The sandbox, and compiling at deploy.',
  ],
]

// One allowance as a row: its name, how much of it is used, and, from four
// fifths of it, how it stands.
let gaugeRow = (name: string, figure: string, hint: string, part: number) =>
  h(
    Rows.Item,
    { as: 'li' },
    h(
      Rows.Main,
      null,
      h(Rows.Name, { as: 'span' }, name),
      h(Rows.Meta, { mod: 'wrap' }, figure, hint ? ` · ${hint}` : ''),
    ),
    part >= WARN
      ? h(
        Rows.Status,
        null,
        status(part >= 1 ? 'At the limit' : 'Near the limit', 'negative'),
      )
      : null,
  )

// The Billing page's month (T-131895): every allowance the space answers to
// and how much of it is used, with its budget for models and voice.
let allowances = (view: PaymentView, month: Allowances) => {
  let rows = ALLOWANCES.filter(([what]) => month.limits[what])
    .map(([what, name, read, hint]) => {
      let g = month.limits[what]!
      // Request units are read by the hourly sweep, so before its first
      // reading of the month there is no figure, and zero would be a claim.
      let figure = what == 'requests' && !month.read
        ? `None counted yet this month, of ${read(g.limit)}`
        : `${read(g.used)} of ${read(g.limit)}`
      return gaugeRow(name, figure, hint, g.used / g.limit)
    })
  let { spent, held, estimated, limit } = month.budget
  let drawn = [
    `${share(spent, limit)} used`,
    held ? `${share(held, limit)} held by calls still running` : '',
    estimated
      ? `${share(estimated, limit)} estimated, which doesn’t count`
      : '',
  ].filter(Boolean).join(', ')
  let read = month.read ? `, last read at ${month.read.slice(11, 16)} UTC` : ''
  return h(
    Card,
    {
      ...heading(billingSections.month),
      subtitle: `What ${
        spaceHost(hostOf(view), view.space.slug)
      } has used since the 1st, counted hourly${read}. Each starts again on the 1st, except what the space holds.`,
    },
    h(
      Rows,
      { as: 'ul' },
      rows,
      gaugeRow(
        'Models and voice',
        drawn,
        'Your Operator’s and your apps’ models and voices, from this space’s budget.',
        limit ? (spent + held) / limit : 0,
      ),
    ),
  )
}

// Selling reads from the same rows on first paint and after a change to
// the space's plan or connected account.
let sellingPage = (view: PaymentView, rows: PaymentRows) => {
  let at = rows.selling
  if (!at) return h('p', null, 'Selling is not available for this space yet.')
  return [
    paymentAccount(view, at, rows.plan),
    at.donations ? donationAccounts(at.donations) : null,
    offered(at.provider),
    at.costs && at.fee != null ? costing(view, at, at.costs, at.fee) : null,
  ]
}

let donationAccounts = ({ borrowed, canLend, lent, spaces }: Donations) =>
  borrowed || canLend || lent.length
    ? h(
      Card,
      { className: 'Bill', title: 'Shared donation accounts' },
      borrowed
        ? h(
          'p',
          null,
          borrowed.active
            ? `Donations go to ${
              possessive(borrowed.lender)
            } account, designated ${borrowed.designation}.`
            : `${borrowed.lender} has granted this space a donation account for ${borrowed.designation}. The grant is currently unused.`,
        )
        : null,
      lent.length
        ? h(
          Rows,
          { as: 'ul' },
          lent.map((loan) =>
            h(
              Rows.Item,
              { key: loan.borrower, as: 'li' },
              h(
                Rows.Main,
                null,
                h(Rows.Name, { as: 'span' }, loan.title),
                h(Rows.Meta, null, `Designated: ${loan.designation}`),
              ),
              h(
                Rows.Actions,
                { mod: 'compact' },
                withFeedback(
                  h(Button, {
                    type: 'button',
                    'data-donation-withdraw': loan.borrower,
                    'aria-label':
                      `Stop sharing this account with ${loan.title}`,
                  }, 'Stop sharing'),
                  true,
                ),
              ),
            )
          ),
        )
        : null,
      lent.length
        ? h(
          Form.Hint,
          null,
          'When you stop sharing, new checkouts end. Open checkouts and monthly gifts already set up continue on this account.',
        )
        : null,
      canLend
        ? h(
          Form,
          { 'data-donation-loan': '' },
          h(
            Form.Label,
            { as: 'h3' },
            'Let another space take donations through this account',
          ),
          spacePick({
            id: 'donation-borrower',
            name: 'borrower',
            label: 'Space',
            spaces: spaces ?? [],
            empty:
              'You have no other space yet. Make one, or add a friend on yaks.app, to share this account with it.',
          }),
          spaces?.length
            ? h(
              Fragment,
              null,
              labeled(
                'donation-designation',
                'Fund designation',
                h(Field, {
                  id: 'donation-designation',
                  name: 'designation',
                  maxlength: 200,
                  placeholder: 'e.g. Building fund',
                }),
                'What donors read their gift is for. It starts as the space’s name.',
              ),
              h(Button, { type: 'submit' }, 'Share account'),
              said(),
            )
            : null,
        )
        : null,
    )
    : null

let paymentAccount = (view: PaymentView, at: Selling, plan: PlanCard) => {
  let by = at.provider
  let paying = paid(plan.tier)
  let ready = at.state == 'ready'
  let connected = at.state != 'none'
  let monthly: Want = { tier: 'plus', per: 'month' }
  let actions = [
    !paying && plan.sold.plus.includes(monthly.per) && !plan.awaiting
      ? h(
        Card.Action,
        doorProps('checkout', monthly),
        `Subscribe — ${planPrice('plus')}`,
      )
      : null,
    paying && !ready
      ? h(
        Card.Action,
        doorProps('start'),
        at.state == 'setup' ? 'Continue setup' : `Create a ${by} account`,
      )
      : null,
    ready || !paying && connected
      ? h(
        Card.Action,
        { type: 'button', 'data-sell-stop': '' },
        `Disconnect ${by}`,
      )
      : null,
  ].filter(Boolean)
  return h(
    Card,
    {
      className: 'Bill',
      title: by,
      status: ready
        ? status('Connected', 'positive')
        : at.state == 'setup'
        ? status('Setup unfinished', 'negative')
        : status('Not connected'),
      actions: actions.map((control) => withFeedback(control, true)),
    },
    at.due?.length
      ? h(
        'div',
        null,
        h('p', null, `${by} is waiting for:`),
        h('ul', null, at.due.map((d) => h('li', { key: d }, d))),
      )
      : null,
    h(
      'p',
      null,
      at.house
        ? `This space uses yaks.app’s ${by} account as the house.`
        : ready
        ? `Payments go to your ${by} account, and ${by} pays you into your bank account.`
        : `Connect ${by} to accept card payments and receive payouts in your bank account.`,
    ),
    h(
      'p',
      null,
      paying
        ? `Selling is included in ${planName(plan.tier)}. `
        : `Selling requires the Plus plan (${
          planPrice('plus')
        }) or the Pro plan. `,
      h('a', { href: managePath('billing', view.space.slug) }, 'View billing'),
    ),
    paying && at.linkable
      ? h(
        'div',
        null,
        `Already have a ${by} account? `,
        withFeedback(leaving(
          'link',
          `Connect your ${by} account`,
          undefined,
          true,
        )),
      )
      : null,
  )
}

let fact = (name: Kids, meta: Kids) =>
  h(
    Rows.Item,
    { as: 'li' },
    h(
      Rows.Main,
      null,
      h(Rows.Name, { as: 'span', mod: 'wrap' }, name),
    ),
    h(Rows.Detail, { mod: 'plain' }, h(Rows.Meta, null, meta)),
  )

let offered = (by: string) =>
  h(
    Card,
    heading(sellingSections.products),
    h(
      Rows,
      { as: 'ul' },
      fact(
        'One-time products',
        'Sell products at a set price or quote each order. Carts can include multiple items and shipping.',
      ),
      fact(
        'Subscriptions',
        `Charge customers monthly or yearly. Customers can manage or cancel their subscription in ${by}.`,
      ),
      fact(
        'Donations',
        h(
          'a',
          { href: '#' + sellingSections.donations.id },
          'Donation funds for one-time or monthly gifts',
        ),
      ),
    ),
    h(
      More,
      null,
      h(More.Summary, null, 'How payments work'),
      h(
        More.Body,
        null,
        h(
          'p',
          null,
          `Customers pay on ${by}’s checkout page. Orders and receipts are handled in your app.`,
        ),
        h(
          'p',
          null,
          `You deliver orders and help your customers. Manage refunds and disputes in ${by}. Only ${by} receives your ID and bank details.`,
        ),
      ),
    ),
  )

// Cents as a person reads a fee: `30¢`, `$15`, or `$0.88` in a sum.
let small = (cents: number) => cents < 100 ? `${cents}¢` : amount(cents)
let usd = (cents: number) => `$${(cents / 100).toFixed(2)}`

// The sale the costs are worked through.
let EXAMPLE = 2000

// Every cost of selling, and a sale worked through them.
let costing = (
  view: PaymentView,
  at: Selling,
  costs: Costs,
  fee: number,
) => {
  let by = at.provider
  let env = hostOf(view)
  // The house's sales are the platform's own, which pays itself nothing.
  let bps = at.house ? 0 : fee
  let card = `${rate(costs.card.bps)} + ${small(costs.card.cents)}`
  let sale = kept(EXAMPLE, bps, costs.card)
  let line = (name: Kids, value: string) =>
    h(
      Table.Row,
      null,
      h(Table.Cell, null, name),
      h(Table.Cell, { mod: 'num' }, value),
    )
  return h(
    Card,
    { title: 'What it costs' },
    h(
      Rows,
      { as: 'ul' },
      fact(`${by}: ${perUnit(card, 'payment')}`, [
        `On a card from the ${costs.country}. A card from another country adds ${
          rate(costs.abroad)
        }. Rates in other countries are on `,
        h(
          'a',
          { href: costs.pricing, target: '_blank', rel: 'noopener' },
          `${by}’s pricing page`,
        ),
        '.',
      ]),
      costs.recurring
        ? fact(
          `${by} Billing: ${
            perUnit(rate(costs.recurring), 'recurring payment')
          }`,
          'Added to processing fees on subscriptions and monthly donations.',
        )
        : null,
      fact(
        bps
          ? `yaks.app: ${
            perUnit(rate(bps), 'product sale or subscription payment')
          }`
          : 'yaks.app: no fee per payment',
        'yaks.app takes no fee on donations.',
      ),
      fact(
        'Payouts',
        `${by} pays into your bank about ${costs.payout.days} days after each sale. Your first payout comes about ${costs.payout.first} days after your first sale.`,
      ),
      fact(
        'Refunds',
        (costs.refunded
          ? `${by} gives its fee back on a refund.`
          : `${by} keeps its fee on a refunded payment.`) +
          (bps ? ' yaks.app gives its fee back.' : ''),
      ),
      fact(
        `Disputes: ${perUnit(small(costs.dispute), 'dispute')}`,
        `If a buyer disputes a charge with their bank, ${by} charges you ${
          small(costs.dispute)
        }, and gives it back if you win.`,
      ),
      fact(
        'Sales tax',
        'Checkout adds no sales tax: the buyer pays the price your app shows. Any sales tax you owe is yours to pay.',
      ),
    ),
    h(
      Section.Title,
      { as: 'h3' },
      `A ${amount(EXAMPLE)} one-time product sale`,
    ),
    h(
      Table,
      { cols: [null, 'num'] },
      h(
        Table.Body,
        null,
        line('The buyer pays', usd(EXAMPLE)),
        line(`${by}’s fee, ${card}`, `−${usd(sale.provider)}`),
        line(`yaks.app’s fee, ${rate(bps)}`, `−${usd(sale.platform)}`),
        line(h('b', null, 'Reaches your bank'), usd(sale.seller)),
      ),
    ),
    h(
      Form.Hint,
      null,
      'The same fee is on the ',
      h(
        'a',
        { href: url(env, '/pricing'), target: '_blank', rel: 'noopener' },
        'pricing page',
      ),
      ', and the ',
      h(
        'a',
        { href: url(env, '/terms'), target: '_blank', rel: 'noopener' },
        'terms',
      ),
      ' say what selling asks of you.',
    ),
  )
}
