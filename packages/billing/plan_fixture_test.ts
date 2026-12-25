import type { Bundle } from '@yaks/graph'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { type BillingRows, type BillingView, billingView } from './plan-view.ts'
import {
  allowancesLine,
  allowancesRow,
  billedLine,
  billedRows,
  planLine,
  planRow,
} from './plan-rows.ts'
import type { PlanCard } from './billing.ts'

export let SPACE = 'space-ada'

/** Every paid plan sold by the month and the year. */
export let SOLD: PlanCard['sold'] = {
  plus: ['month', 'year'],
  pro: ['month', 'year'],
}

/** Ada's space's Billing page, as the server says it beside the rows. */
export let billingShown = (over: Partial<BillingView> = {}): BillingView => ({
  person: 'person-ada',
  space: { eid: SPACE, slug: 'ada', title: 'ada' },
  apex: 'yaks.app',
  ...over,
})

/** The rows the page is drawn from: a free space nothing bills. */
export let billingRows = (over: Partial<BillingRows> = {}): BillingRows => ({
  plan: { tier: 'free', ends: '', known: false, sold: SOLD },
  ...over,
})

/** The page `view` drawn from `rows` as a server draws it. */
export let page = (
  view = billingShown(),
  rows = billingRows(),
): HTMLElement => {
  let html = renderToString(
    h(
      'div',
      { 'data-view': 'billing', 'data-billing-view': JSON.stringify(view) },
      billingView(view, rows),
    ),
  )
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  return document.querySelector<HTMLElement>('[data-view]')!
}

/** The text the page drawn as `view` says of `rows`. */
export let said = (
  view: Partial<BillingView> = {},
  rows: Partial<BillingRows> = {},
): string => page(billingShown(view), billingRows(rows)).textContent!

/** Each line's rows in a page graph, from `rows`. */
export let lines = (rows = billingRows()): [string, Bundle[]][] => [
  [planLine(SPACE), [planRow(SPACE, rows.plan)]],
  [billedLine(SPACE), billedRows(SPACE, rows.payer ?? null)],
  [
    allowancesLine(SPACE),
    rows.allowances ? [allowancesRow(SPACE, rows.allowances)] : [],
  ],
]
