// The admin's Funnel page as it draws a funnel's counts and an ad report.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { markup } from '@yaks/html'
import { parseHTML } from 'linkedom'
import { funnelView } from './admin-funnel-view.ts'
import type { Funnel } from './funnel.ts'

let step = (name: string, n: number, of?: string, share?: number) => ({
  name,
  say: name,
  n,
  ...of ? { of, share } : {},
})
let f: Funnel = {
  since: '2026-12-22T00:00:00.000Z',
  stages: [
    step('first_app', 2),
    step('back', 3, 'first_app', 1.5),
  ],
  steps: [
    step('home_loaded', 40),
    step('started', 4),
    step('first_app', 2),
    step('signup', 1),
    step('returned', 3),
    step('first_deploy', 13, 'first_app', 6.5),
  ],
  apart: [{ client: 'test', step: 'signup', n: 2 }, {
    client: 'bot',
    step: 'home',
    n: 5,
  }],
  from: [{ site: 'www.google.com', n: 2 }],
  buttons: [],
  campaigns: [{
    name: 'x/cpc/games',
    home: 9,
    home_loaded: 6,
    click: 0,
    signup: 1,
    checkout: 0,
  }],
  variants: [],
  daily: { from: '2026-12-27', steps: { home_loaded: [10, 30] } },
}
let cohorts = {
  current: {
    home_loaded: 30,
    started: 3,
    first_app: 1,
    signup: 1,
    plan_payment: 0,
  },
  previous: {
    home_loaded: 6,
    started: 0,
    first_app: 0,
    signup: 0,
    plan_payment: 0,
  },
  returning: 3,
  partial: false,
}
let ads = [{
  network: 'x',
  title: 'X',
  at: '2026-12-29T01:21:00.000Z',
  ads: [{
    id: 'a',
    group: 'Game makers',
    words: 'Describe your game to Yaks.',
    picture: 'https://pbs.twimg.com/media/a.jpg',
    campaign: 'x/cpc/games',
    content: 'build',
    running: true,
    from: '2026-12-28T22:35:00Z',
    days: {
      from: '2026-12-27',
      spend: [0, 2],
      views: [0, 500],
      clicks: [0, 8],
    },
  }],
}]

test('the funnel is drawn a step a bar, never over the whole of a step, with each ad as itself and what it cost', () => {
  let { document } = parseHTML(
    `<main>${markup(funnelView(f, 7, { ads, cohorts }))}</main>`,
  )
  let text = document.querySelector('main')!.textContent!
  assertEquals(
    [...document.querySelectorAll('.Funnel_Label')].map((e) => e.textContent),
    ['Came', 'Started', 'Built an app', 'Signed up', 'Paid'],
  )
  // Activity totals above are not the counts in the cohort.
  assertEquals(
    [...document.querySelectorAll('.Funnel_Note')].map((e) => e.textContent),
    [
      '6 the week before',
      '10% of the previous step · 0 the week before',
      '33% of the previous step · 0 the week before',
      '100% of the previous step · 0 the week before',
      '0% of the previous step · 0 the week before',
    ],
  )
  // Nor in the counts folded under the last line.
  assertEquals(
    [...document.querySelectorAll('.Fields_Value')].map((e) => e.textContent)
      .filter((said) => /\d{3,}%/.test(said ?? '')),
    [],
  )
  assertEquals(
    document.querySelector('.Funnel_Picture')?.getAttribute('src'),
    'https://pbs.twimg.com/media/a.jpg',
  )
  for (
    let said of [
      'Describe your game to Yaks.',
      '$2.00',
      '$0.25',
      'X ad Game makers started',
      'Returning visitors',
      "X's numbers, read",
      'Left out: 2 by test accounts, 0 our own, 5 by bots and agents.',
    ]
  ) assertEquals(text.includes(said), true, said)
  assertEquals(document.querySelectorAll('.Chart_Mark').length, 1)
})

test('the funnel distinguishes a first ad refresh from a successful empty report', () => {
  let reading = { network: 'x', title: 'X', ads: [] }
  let first = markup(funnelView(f, 7, { ads: [reading] }))
  let empty = markup(funnelView(f, 7, { ads: [{ ...reading, at: ads[0].at }] }))
  assertEquals(first.includes('numbers are being read'), true)
  assertEquals(first.includes('No ads yet.'), false)
  assertEquals(empty.includes('No ads yet.'), true)
  assertEquals(empty.includes('numbers are being read'), false)
})
