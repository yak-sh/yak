/**
 * A space's Billing page (`/manage/<space>/billing`), drawn from rows
 * (./plan-rows.ts): the space's plan card, whom it is billed to, and its month
 * against its allowances. The server draws it for the first paint, and the
 * browser draws it again as the rows move (./plan-browser.ts), which is also
 * where its buttons write.
 *
 * @module
 */
import { createElement as h, type ReactNode as Kids } from 'react'
import {
  Button,
  Card,
  type El,
  Field,
  Form,
  More,
  Plan,
  Plans,
  Rows,
  Stack,
} from '@yaks/ui/parts'
import { day } from '@yaks/ui/relative'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { size } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import { amount, count, dollars, perUnit } from '@yaks/text/money'
import type { Door } from '@yaks/connections/leave'
import {
  billingSections,
  heading,
  labeled,
  said,
  status,
  withFeedback,
} from '@yaks/dashboard/page-parts'
import { type Host, spaceHost, url } from '@yaks/platform/host'
import {
  DOMAIN_RENEWAL,
  extraPrice,
  NAMES,
  paid,
  PLAN_SUPPORT,
  planAmount,
  planName,
  planPrice,
  type Tier,
  TIERS,
  WARN,
} from '@yaks/platform/plans'
import type { Per } from '@yaks/host/payments'
import type { Payer, PlanCard, Want } from './billing.ts'
import { buildingCredit, PERIODS, planFacts } from './plan-details.ts'
import {
  type Allowances,
  allowancesOf,
  missingParts,
  payerOf,
  planOf,
} from './plan-rows.ts'
import { type Ceiling, FILE_PRICE_SAID, PAST_RATE_SAID } from './standing.ts'

/** What the page says beside the rows: whose it is, which space, and the zone
 * the space answers under. */
export type BillingView = {
  person: string
  space: { eid: string; slug: string; title: string }
  apex: string
}

/** The rows the page is drawn from. */
export type BillingRows = {
  plan: PlanCard
  payer?: Payer
  allowances?: Allowances
  missing?: string[]
}

/** What the rows a page graph holds draw; nothing until the plan is in. */
export let billingOf = (rows: Bundle[]): BillingRows | undefined => {
  let plan = planOf(rows)
  return plan && {
    plan,
    payer: payerOf(rows),
    allowances: allowancesOf(rows),
    missing: missingParts(rows),
  }
}

/** The page `view` says, drawn from `rows`. */
export let billingView = (
  view: BillingView,
  rows: BillingRows,
  period?: Per,
): Kids => [
  h(ErrorNotice, { 'data-payment-status': '' }),
  ...rows.missing?.map((message) =>
    h('p', { role: 'status', key: message }, message)
  ) ?? [],
  planCard(view, rows.plan, rows.payer, period),
  rows.allowances ? allowances(view, rows.allowances, rows.plan.tier) : null,
]

let hostOf = (view: BillingView): Host => ({ APEX: view.apex })

/** What makes a button leave for the provider's page
 * (@yaks/connections/leave `leavePress`). */
export let doorProps = (door: Door, want?: Want): Record<string, unknown> => ({
  type: 'button',
  className: 'Bill_Go',
  'data-door': door,
  'data-plan': want?.tier,
  'data-per': want?.per,
})

/** A button that leaves for the provider's page. */
export let leaving = (
  door: Door,
  label: string,
  want?: Want & { space?: string },
  quiet = false,
): El =>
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

let planAction = (plan: PlanCard, tier: Tier, per: Per, space: string) => {
  let extend = per == 'year' && tier == 'plus' && plan.tier == 'plus' &&
    !!plan.through &&
    !plan.awaiting && !plan.invoicing
  if (
    tier != 'free' && (canBuy(plan) || extend) && plan.sold[tier].includes(per)
  ) {
    let verb = (plan.free || extend) && tier == 'plus' ? 'Keep' : 'Get'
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
let offer = (plan: PlanCard, tier: Tier, per: Per, space: string) => {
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
      per == 'year' && action.props['data-door'] == 'checkout'
        ? h(
          Form.Hint,
          null,
          `Pay ${amount(planAmount(tier, per))} at checkout. ${
            plan.free || tier == 'plus' && plan.tier == 'plus' && plan.through
              ? 'The 12 paid months start when your current time ends.'
              : 'Your paid year starts right away.'
          }`,
        )
        : null,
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

let periods = (per: Per) =>
  h(
    Form.Line,
    { role: 'group', 'aria-label': 'Billing period' },
    ...PERIODS.map((at) =>
      h(Button, {
        key: at,
        type: 'button',
        mod: at == per && 'go',
        'aria-pressed': at == per,
        'data-billing-period': at,
      }, at == 'month' ? 'Monthly' : `Yearly · save ${savings()}`)
    ),
  )

let months = (n: number) => `${n} free ${n == 1 ? 'month' : 'months'}`

// The next charge, and the free months invites earned: those that moved the
// charge are said with it.
let earned = ({ charges, earned: got }: PlanCard) => {
  let moved = charges && got?.moved
  let says = [
    charges
      ? `Your next charge is on ${day(charges, 'UTC')}${
        moved ? `, after ${months(moved)} you earned from invites` : ''
      }.`
      : '',
    got && !moved ? `You’ve earned ${months(got.months)} from invites.` : '',
  ].filter(Boolean)
  return says.length ? h('p', null, says.join(' ')) : null
}

// Someone the provider has met can still read receipts after cancelling.
let planCard = (
  view: BillingView,
  plan: PlanCard,
  payer?: Payer,
  period?: Per,
) => {
  let env = hostOf(view)
  let host = spaceHost(env, view.space.slug)
  let space = view.space.title || host
  let sold = Object.values(plan.sold).flat()
  let per = period ??
    (plan.tier == 'plus' && plan.through && plan.sold.plus.includes('year') ||
        canBuy(plan) && !sold.includes('month') && sold.includes('year')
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
    earned(plan),
    plan.free
      ? h(
        'p',
        null,
        `You have ${planName('plus')} free through ${day(plan.free, 'UTC')}. ${
          per == 'month'
            ? 'Monthly billing starts when your free time ends.'
            : 'A yearly purchase keeps all of that time.'
        }`,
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

// Each allowance as the Billing page names it and how its figures read.
// Request units and compute seconds are an agent's to read, in app_list
// (./standing.ts `gauged`): a person has nothing to decide by them.
let ALLOWANCES: [Ceiling, string, (n: number) => string, string][] = [
  ['apps', 'Apps', count, ''],
  ['bytes', 'App data', size, ''],
  ['files', 'Photos and files', size, ''],
  ['emails', 'Emails', count, 'Sent and received.'],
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

// A part of the month's AI use in words, the nearest of these.
let PARTS: [number, string][] = [
  [0.1, 'About a tenth'],
  [0.25, 'About a quarter'],
  [1 / 3, 'About a third'],
  [0.5, 'About half'],
  [2 / 3, 'About two thirds'],
  [0.75, 'About three quarters'],
  [0.9, 'Most'],
]

let partSaid = (part: number) =>
  part <= 0
    ? 'None'
    : part >= 1
    ? 'All'
    : part < 0.05
    ? 'A little'
    : PARTS.reduce((a, b) =>
      Math.abs(b[0] - part) < Math.abs(a[0] - part) ? b : a
    )[1]

// The Billing page's month (T-131895): what the space holds, its emails and
// its AI use. A paid plan's AI use is sold in dollars, so it is said in them;
// the Free plan's is said without an amount, as its plan card says it.
let allowances = (view: BillingView, month: Allowances, tier: Tier) => {
  let rows = ALLOWANCES.filter(([what]) => month.limits[what])
    .map(([what, name, read, hint]) => {
      let g = month.limits[what]!
      return gaugeRow(
        name,
        `${read(g.used)} of ${read(g.limit)}`,
        hint,
        g.used / g.limit,
      )
    })
  let { spent, limit, credit } = month.budget
  let part = limit ? spent / limit : 0
  let priced = paid(tier) && limit >= 1
  let whole = priced ? amount(Math.round(limit) * 100) : 'allowance'
  // The plan card says the plan's own dollars, so credit past them is named.
  let hint = priced && credit >= 1
    ? `Includes ${amount(Math.round(credit) * 100)} of building credit.`
    : ''
  return h(
    Card,
    {
      ...heading(billingSections.month),
      subtitle: `What ${
        spaceHost(hostOf(view), view.space.slug)
      } has used. Emails and AI use start again on the 1st.`,
    },
    h(
      Rows,
      { as: 'ul' },
      rows,
      gaugeRow(
        'AI use',
        `${partSaid(part)} of this month’s ${whole}`,
        hint,
        part,
      ),
    ),
  )
}
