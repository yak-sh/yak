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
    step('back', 3),
  ],
  steps: [
    step('home_loaded', 40),
    step('typed', 7),
    step('started', 4),
    step('first_app', 2),
    step('signup', 1),
    step('returned', 3),
    step('first_deploy', 13),
  ],
  apart: [{ client: 'test', step: 'signup', n: 2 }, {
    client: 'bot',
    step: 'home',
    n: 5,
  }],
  from: [{ site: 'www.google.com', n: 2 }],
  badges: [{ space: 'church', n: 1, apps: ['a', 'b'] }],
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
  before: { since: '2026-12-15T00:00:00.000Z', steps: { returned: 6 } },
  daily: { from: '2026-12-27', steps: { home_loaded: [10, 30] } },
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

test('the funnel is drawn a step a bar, coming back apart, with each ad as itself and what it cost', () => {
  let { document } = parseHTML(
    `<main>${markup(funnelView(f, 7, { ads }))}</main>`,
  )
  let text = document.querySelector('main')!.textContent!
  assertEquals(
    [...document.querySelectorAll('.Funnel_Label')].map((e) => e.textContent),
    ['Came', 'Typed', 'Started', 'Built an app', 'Signed up', 'Paid'],
  )
  assertEquals(
    [...document.querySelectorAll('.Funnel_Note')].map((e) => e.textContent),
    [
      '0 the week before',
      `Counted since ${
        document.querySelectorAll('.Funnel_Note')[1].querySelector('time')!
          .textContent
      }`,
      '0 the week before',
      '0 the week before',
      '0 the week before',
      '0 the week before',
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
  // Each moment is one the page's script says again on the reader's clock.
  assertEquals(
    document.querySelectorAll('time[data-exact]').length,
    document.querySelectorAll('time').length,
  )
  assertEquals(text.includes(' UTC.'), false)
  for (
    let said of [
      '6 the week before',
      'Each bar counts everyone who took that step in this period',
      'Describe your game to Yaks.',
      '$2.00',
      '$0.25',
      'X ad Game makers started',
      "X's numbers, read",
      'Left out: 2 by test accounts, 0 our own, 5 by bots and agents.',
    ]
  ) assertEquals(text.includes(said), true, said)
  assertEquals(document.querySelectorAll('.Chart_Mark').length, 1)
  // Each source and each ad opens the sessions recorded from it.
  let links = (s: string) =>
    [...document.querySelectorAll(s)].map((a) => a.getAttribute('href'))
  assertEquals(links('.Table_Cell a'), [
    '/admin/replays?days=7&campaign=x%2Fcpc%2Fgames',
    '/admin/replays?days=7&from=google.com',
    '/admin/replays?days=7&app=a&app=b',
  ])
  assertEquals(links('.Funnel_Ads a'), [
    '/admin/replays?days=7&campaign=x%2Fcpc%2Fgames&content=build',
  ])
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
