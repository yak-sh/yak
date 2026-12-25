/**
 * A space's Selling page (`/manage/<space>/selling`), drawn from rows
 * (./payment-rows.ts): where it stands with selling, its plan card, and what
 * may be sold. The server draws it for the first paint, and the browser draws
 * it again as the rows move (./payment-browser.ts), which is also where its
 * buttons write. The plan itself is Billing's (@yaks/billing/plan-view).
 *
 * Every number is read where it is set: the platform's fee from the
 * directory, the plan's price from @yaks/platform/plans, the provider's own
 * fees from what it publishes (@yaks/host/payments `Costs`), and the $20 sale
 * is worked from those (./fee.ts `kept`).
 *
 * @module
 */
import {
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode as Kids,
} from 'react'
import {
  Button,
  Card,
  Field,
  Form,
  Loading,
  More,
  Rows,
  Section,
  Stack,
  Table,
} from '@yaks/ui/parts'
import type { Costs } from '@yaks/host/payments'
import { possessive } from '@yaks/text'
import type { Donations } from './donation-loans.ts'
import { spacePick } from '@yaks/ui/space-pick'
import { type Host, url } from '@yaks/platform/host'
import { kept, rate } from './fee.ts'
import { paid, planName, planPrice } from '@yaks/platform/plans'
import { amount, perUnit } from '@yaks/text/money'
import {
  heading,
  labeled,
  said,
  sellingSections,
  status,
  withFeedback,
} from '@yaks/dashboard/page-parts'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import type { PlanCard, Want } from '@yaks/billing/billing'
import { planOf } from '@yaks/billing/plan-rows'
import { doorProps, leaving } from '@yaks/billing/plan-view'
import { managePath } from '@yaks/platform/routes'
import type { Bundle } from '@yaks/graph'
import { type Selling, sellingOf } from './payment-rows.ts'

/** What the page says beside the rows: whose it is, which space, and the zone
 * the space answers under. */
export type PaymentView = {
  person: string
  space: { eid: string; slug: string; title: string }
  apex: string
}

/** The rows the page is drawn from. */
export type PaymentRows = {
  plan: PlanCard
  selling?: Selling
  missing?: string[]
}

/** What the rows a page graph holds draw; nothing until the plan is in. */
export let paymentOf = (rows: Bundle[]): PaymentRows | undefined => {
  let plan = planOf(rows)
  let selling = sellingOf(rows)
  return plan && {
    plan,
    selling,
    missing: selling?.missing ? [selling.missing] : [],
  }
}

export let donationFunds = (content: Kids): ReactElement =>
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
): Kids => [
  h(ErrorNotice, { 'data-payment-status': '' }),
  ...rows.missing?.map((message) =>
    h('p', { role: 'status', key: message }, message)
  ) ?? [],
  sellingPage(view, rows),
]

let hostOf = (view: PaymentView): Host => ({ APEX: view.apex })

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
