import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { bindPayment, fill } from './payment-browser.ts'
import { sellingLine, sellingRow } from './payment-rows.ts'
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
let acts = (g: ReturnType<typeof bound>['g']) =>
  g.wrote.map((b) => b.map(({ entity: _, ...act }) => act))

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
  let { root, g } = bound({ rows })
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
