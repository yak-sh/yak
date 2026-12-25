import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { WriteRefused } from '@yaks/client'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { bindPayment, fill } from './payment-browser.ts'
import { SAVE_THROUGH, type SavingForm } from '@yaks/dashboard/page-parts'
import {
  allowancesLine,
  missingRow,
  planLine,
  planRow,
  sellingLine,
  sellingRow,
} from './payment-rows.ts'
import {
  fundsLater,
  type PaymentRows,
  type PaymentView,
} from './payment-view.ts'
import { graph } from '../dashboard/page-graph_fixture_test.ts'
import {
  lines,
  page,
  paymentRows,
  paymentShown,
  SOLD,
  SPACE,
} from './payment_fixture_test.ts'

// A payment page bound to a page graph holding `rows`, each write answered
// by `answer`, and every page it left for kept in `went`.
let bound = (
  { view = paymentShown(), rows = paymentRows(), answer = ok }: {
    view?: PaymentView
    rows?: PaymentRows
    answer?: (b: Bundle[]) => Promise<Bundle[]>
  } = {},
) => {
  let root = page(view, rows)
  let g = graph(answer)
  for (let [line, held] of lines(rows)) g.set(line, held)
  let went: string[] = []
  bindPayment(root, g, (url) => went.push(url))
  let click = async (selector: string) => {
    root.querySelector<HTMLElement>(selector)!.click()
    for (let n = 0; n < 5; n++) await Promise.resolve()
  }
  return { root, g, went, click }
}
let ok = (b: Bundle[]) => Promise.resolve(b)
let refused = (b: Bundle[]) =>
  Promise.reject(
    new WriteRefused(b, {
      error: 'conflict',
      message: 'Ada is already on the Plus plan.',
    } as never),
  )
let acts = (g: ReturnType<typeof bound>['g']) =>
  g.wrote.map((b) => b.map(({ entity: _, ...act }) => act))

test('the plan bought elsewhere redraws the page without a reload', () => {
  let { root, g } = bound()
  equal(!!root.querySelector('[data-door="checkout"]'), true)
  g.set(planLine(SPACE), [
    planRow(SPACE, { tier: 'plus', ends: '', known: true, sold: SOLD }),
  ])
  equal(!!root.querySelector('[data-door="checkout"]'), false)
  equal(!!root.querySelector('[data-door="portal"]'), true)
})

test('a plan button leaves for the page the door answers', async () => {
  let answer = (b: Bundle[]) =>
    Promise.resolve(b.map((x) => ({
      ...x,
      leave: { ...x.leave as object, url: 'https://pay.test/c' },
    })))
  let { g, went, click } = bound({ answer })
  await click('[data-billing-period="year"]')
  await click('[data-plan="pro"][data-per="year"]')
  equal(acts(g), [[{
    leave: { space: SPACE, door: 'checkout', tier: 'pro', per: 'year' },
  }]])
  equal(went, ['https://pay.test/c'])
})

test('the yearly choice survives new rows and can be switched back', async () => {
  let plan = { tier: 'free' as const, ends: '', known: false, sold: SOLD }
  let { root, g, click } = bound({ rows: paymentRows({ plan }) })
  let period = () =>
    root.querySelector('[data-billing-period][aria-pressed="true"]')
      ?.getAttribute('data-billing-period')
  let offers = () =>
    [...root.querySelectorAll('[data-door="checkout"]')]
      .map((button) => button.getAttribute('data-per'))
  equal(offers(), ['month', 'month'])
  await click('[data-billing-period="year"]')
  g.set(planLine(SPACE), [planRow(SPACE, { ...plan, invoice: 60 })])
  equal(period(), 'year')
  equal(offers(), ['year', 'year'])
  await click('[data-billing-period="month"]')
  equal(offers(), ['month', 'month'])
})

test('a refusal is said on the card the button is in', async () => {
  let { root, went, click } = bound({ answer: refused })
  await click('[data-door="checkout"]')
  equal(went, [])
  let plus = root.querySelector('#plan-plus [role=alert]')!
  let pro = root.querySelector('#plan-pro [role=alert]')!
  equal([plus.textContent, pro.textContent], [
    'Ada is already on the Plus plan.',
    '',
  ])
  plus.parentElement!.querySelector<HTMLButtonElement>(
    '[aria-label="Dismiss error"]',
  )!.click()
  equal(plus.textContent, '')
})

test('the cap joins the Save bar, and the invoice is asked for in its form', async () => {
  let rows = paymentRows({
    plan: {
      tier: 'pro',
      ends: '',
      known: false,
      sold: { plus: [], pro: ['year'] },
      overage: { cap: 0, drawn: 0, likely: 0, billable: true },
    },
  })
  let { root, g } = bound({ rows })
  let cap = root.querySelector<SavingForm>('form[data-save="overage-cap"]')!
  let body = new FormData()
  body.set('cap', '25')
  await cap[SAVE_THROUGH]!(body)
  equal(acts(g), [[{ overageCap: { space: SPACE, cap: 25 } }]])
  let free = bound({
    rows: paymentRows({
      plan: { tier: 'free', ends: '', known: false, sold: SOLD, invoice: 60 },
    }),
  })
  let invoice = '#plan-pro details:not([hidden]) [data-invoice]'
  equal(!!free.root.querySelector(invoice), false)
  await free.click('[data-billing-period="year"]')
  let form = free.root.querySelector<HTMLFormElement>(invoice)!
  form.querySelector<HTMLInputElement>('[name=email]')!.value = ' a@b.test '
  form.querySelector<HTMLInputElement>('[name=name]')!.value = 'Oak Street'
  let { Event } = form.ownerDocument.defaultView as unknown as {
    Event: typeof globalThis.Event
  }
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  for (let n = 0; n < 5; n++) await Promise.resolve()
  equal(acts(free.g), [[{
    invoiceAsk: { space: SPACE, email: 'a@b.test', name: 'Oak Street' },
  }]])
  equal(
    form.querySelector('[data-said]')!.textContent!.startsWith(
      'We saved your invoice request.',
    ),
    true,
  )
})

test('Disconnect stops selling, and the page redraws as the door answers', async () => {
  let ready = {
    state: 'ready' as const,
    house: false,
    linkable: false,
    provider: 'Paybox',
    fee: 0,
  }
  let rows = paymentRows({
    plan: { tier: 'plus', ends: '', known: true, sold: SOLD },
    selling: ready,
  })
  let { root, g, click } = bound({
    view: paymentShown({ view: 'selling' }),
    rows,
  })
  await click('[data-sell-stop]')
  equal(acts(g), [[{ sellStop: { space: SPACE } }]])
  g.set(sellingLine(SPACE), [sellingRow(SPACE, { ...ready, state: 'none' })])
  equal(!!root.querySelector('[data-sell-stop]'), false)
  equal(
    root.querySelector('[data-door="start"]')?.textContent,
    'Create a Paybox account',
  )
})

test('picking a space to share donations with names the fund after it and sends its eid', async () => {
  let rows = paymentRows({
    plan: { tier: 'plus', ends: '', known: true, sold: SOLD },
    selling: {
      state: 'ready',
      house: false,
      linkable: false,
      provider: 'Paybox',
      fee: 0,
      donations: {
        canLend: true,
        lent: [],
        spaces: [
          { eid: 'loved', slug: 'loved', title: 'Loved First', note: 'Yours' },
          { eid: 'oak', slug: 'oak', title: 'Oak Studio', note: 'Member' },
        ],
      },
    },
  })
  let { root, g } = bound({ view: paymentShown({ view: 'selling' }), rows })
  let form = root.querySelector<HTMLFormElement>('[data-donation-loan]')!
  let fund = form.querySelector<HTMLInputElement>('[name=designation]')!
  let { Event } = root.ownerDocument.defaultView!
  // As a browser picks an option: the others let go.
  let pick = (eid: string) => {
    let select = form.querySelector<HTMLSelectElement>('[name=borrower]')!
    for (let o of select.querySelectorAll('option')) {
      o.toggleAttribute('selected', o.value == eid)
    }
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }
  pick('oak')
  equal(fund.value, 'Oak Studio')
  pick('loved')
  equal(fund.value, 'Loved First')
  fund.value = 'Loved First building fund'
  pick('oak')
  equal(fund.value, 'Loved First building fund')
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  for (let n = 0; n < 5; n++) await Promise.resolve()
  equal(acts(g), [[{
    donationLoan: {
      space: SPACE,
      borrower: 'oak',
      designation: 'Loved First building fund',
      withdraw: false,
    },
  }]])
  equal(fund.value, '')
})

test('until the plan is in, the page stays as the server drew it', () => {
  let root = page()
  let before = root.innerHTML
  bindPayment(root, graph(ok))
  equal(root.innerHTML, before)
})

// A Selling page whose funds are still to be read from `from`.
let unread = (from: string) => {
  let html = renderToString(h('section', null, fundsLater(from)))
  return parseHTML(`<html><body>${html}</body></html>`).document
}

test('Selling puts its donation funds in place once they are read', async () => {
  let doc = unread('/manage/ada/selling?funds=1')
  let asked: string[] = []
  await Promise.all(fill(doc, (url) => {
    asked.push(String(url))
    return Promise.resolve(new Response('<p>The Roof</p>'))
  }))
  equal(asked, ['/manage/ada/selling?funds=1'])
  equal(doc.querySelector('section')!.innerHTML, '<p>The Roof</p>')
})

test('Selling says when its donation funds cannot be read, and reports it', async () => {
  let doc = unread('/manage/ada/selling?funds=1')
  let reported: unknown[] = []
  await Promise.all(
    fill(
      doc,
      () => Promise.resolve(new Response('', { status: 500 })),
      (error) => reported.push(error),
    ),
  )
  equal(
    doc.querySelector('section')!.textContent,
    'Donation funds could not load. Reload the page to try again.',
  )
  equal(reported.map(String), [
    'Error: /manage/ada/selling?funds=1 answered 500',
  ])
})

test('an invoice being retried keeps its receipt visible and other purchases closed until confirmation', () => {
  let { root, g } = bound()
  let plan = {
    tier: 'free' as const,
    ends: '',
    known: true,
    sold: SOLD,
    invoice: 60,
  }
  let message = 'Invoice saved. We’ll try again automatically.'
  g.set(planLine(SPACE), [
    planRow(SPACE, { ...plan, invoicing: { state: 'retrying', message } }),
  ])
  equal(root.textContent!.includes(message), true)
  equal(root.querySelector('[data-door="checkout"], [data-invoice]'), null)
  g.set(planLine(SPACE), [planRow(SPACE, { ...plan, awaiting: true })])
  equal(root.textContent!.includes(message), false)
  equal(root.textContent!.includes('Manage billing shows the invoice'), true)
})

test('the plan stays usable when usage cannot load and its warning clears on recovery', () => {
  let { root, g } = bound()
  let line = allowancesLine(SPACE)
  let message = 'Usage is unavailable.'
  g.set(line, [missingRow('allowances', SPACE, message)])
  equal(root.textContent!.includes(message), true)
  equal(!!root.querySelector('[data-door="checkout"]'), true)
  g.set(line, [])
  equal(root.textContent!.includes(message), false)
})
