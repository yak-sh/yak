// The platform's spending page as a browser reads it: dollars by seller under
// the names its host gives, who covered them, and each conversation's cost.
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import { none } from './ledger.ts'
import { type Payer, SpendingPage } from './ui.ts'

let now = Date.parse('2026-12-20T12:00:00Z')
let today = '2026-12-20'
let space: Payer = {
  eid: 's1',
  slug: 'clerk',
  plan: 'Plus',
  about: 'Plan granted without payment',
  month: 4,
  trend: {
    spend: { [today]: 4 },
    sources: { acme: { [today]: 3 }, other: { [today]: 1 } },
    paid: { [today]: 1 },
  },
}
let run = {
  ...none(),
  open: 'c1',
  title: 'Plan the week',
  cost: 3,
  turns: 2,
  until: `${today}T10:00:00Z`,
  helpers: [],
}
let { document } = parseHTML(renderToStaticMarkup(h(
  'main',
  null,
  h(SpendingPage, {
    spaces: [space],
    asked: [
      {
        space,
        spending: { runs: [run], days: {}, prompt: {}, rest: {}, split: null },
      },
      {
        space: { ...space, eid: 's2', slug: 'shut' },
        spending: new Error('It timed out'),
      },
    ],
    base: '/admin',
    now,
    sellers: { acme: 'Acme Models' },
    grants: [{
      name: 'Acme',
      facts: [['Grant', '$10']],
      note: 'Use it first.',
    }],
  }),
)))
let texts = (at: Element, s: string) =>
  [...at.querySelectorAll(s)].map((e) => e.textContent)
let section = (title: string) =>
  [...document.querySelectorAll('section')].find((s) =>
    s.textContent!.startsWith(title)
  )!

test('each seller is listed by the name its host gives, costliest first', () => {
  equal(
    [...section('Each day').querySelectorAll('[data-sort-values]')].map((r) =>
      texts(r, '.Table_Cell').slice(0, 2)
    ),
    [['Acme Models', '$3.00'], ['other', '$1.00']],
  )
})

test('dollars a plan covered are told from those the platform gave', () => {
  let said = texts(section('Each day'), '.Pairs_Value')
  equal(said.slice(-2), ['$1.00 of $4.00 (25%)', '$3.00 (75%)'])
})

test('a space, a conversation and a grant say what the host handed in', () => {
  equal(
    section('Top spaces').querySelector('[title]')?.getAttribute('title'),
    'Plan granted without payment',
  )
  equal(
    section('Top conversations').querySelector('a')?.getAttribute('href'),
    '/admin/s1/operator/c1',
  )
  equal(texts(section('Provider credit pools'), '.Form_Hint'), [
    'Use it first.',
  ])
})

test('a space that could not be read says why', () => {
  equal(texts(section('Could not be read'), '.Rows_Name, .Rows_Detail'), [
    'shut',
    'It timed out',
  ])
})
