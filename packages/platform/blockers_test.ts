import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { graph as fixture } from './page-graph_fixture_test.ts'
import {
  type Asked,
  type Blocker,
  blockerRows,
  blockers,
  blockersHeld,
  blockersOf,
  blockersRead,
  blockersSpace,
} from './blockers.ts'
import { blockersCard, blockersSlot, stepId } from './blockers-view.ts'
import { bindBlockers } from './blockers-browser.ts'
import type { Bundle } from '@yaks/graph'

let asked = (over: Partial<Asked> = {}): Asked => ({
  space: { slug: 'grove' },
  seller: null,
  apps: [
    { eid: 'give', title: 'Give' },
    { eid: 'mail', title: 'Mail' },
    { eid: 'old', title: 'Old', trashed: { at: 'x' } },
  ],
  connections: [],
  uses: [],
  needs: [],
  integrations: new Map([['gmail', { title: 'Gmail', logo: 'g.svg' }]]),
  provider: 'Stripe',
  ...over,
})

let titles = (a: Asked) => blockersOf(a).map((b) => [b.title, b.unblocks])

let gmail = (status: string, directions?: string) => ({
  eid: 'c',
  integration: 'gmail',
  status,
  ...directions ? { directions } : {},
})

test('a needed or broken connection an app uses for everyone blocks it', () => {
  let uses = [{ app: 'mail', connection: 'c' }]
  equal(titles(asked({ connections: [gmail('needed')], uses })), [
    ['Connect Gmail', ['Mail']],
  ])
  equal(titles(asked({ connections: [gmail('broken')], uses })), [
    ['Reconnect Gmail', ['Mail']],
  ])
  equal(titles(asked({ connections: [gmail('connected')], uses })), [])
})

test('a connection nothing uses, each person connects or only a trashed app uses blocks nothing', () => {
  let connections = [gmail('needed')]
  for (
    let uses of [
      [],
      [{ app: 'mail', connection: 'c', each: true }],
      [{ app: 'old', connection: 'c' }],
    ]
  ) equal(titles(asked({ connections, uses })), [])
})

test('payments block until the seller is ready, whatever stage it stands at', () => {
  let needs = [{ eid: 'n', of: 'payments', app: 'give' }]
  let at = (seller: Asked['seller']) =>
    blockersOf(asked({ needs, seller })).map((b) => b.state)
  equal(at(null), ['unstarted'])
  equal(at({ ready: false, submitted: false }), ['unfinished'])
  equal(at({ ready: false, submitted: true }), ['reviewing'])
  equal(at({ ready: true, submitted: true }), [])
  equal(at({ ready: false, submitted: false, house: true }), [])
})

test('several asks for payments are one step naming each app and each direction once', () => {
  let [one, ...rest] = blockersOf(asked({
    needs: [
      { eid: 'n1', of: 'payments', app: 'give', directions: 'Apply.' },
      { eid: 'n2', of: 'payments', app: 'mail', directions: 'Apply.' },
      { eid: 'n3', of: 'payments', directions: 'Attach both letters.' },
    ],
  }))
  equal(rest, [])
  equal([one.request, one.unblocks, one.directions], [
    'n1',
    ['Give', 'Mail'],
    'Apply.\n\nAttach both letters.',
  ])
})

test('rows round-trip in order, per person and space', () => {
  let all = blockersOf(asked({
    connections: [gmail('needed', 'Use the church account.')],
    uses: [{ app: 'mail', connection: 'c' }],
    needs: [{ eid: 'n', of: 'payments', app: 'give' }],
  }))
  let rows = blockerRows('ada', 'S', all)
  equal(blockersHeld(rows.toReversed(), 'S'), all)
  equal(blockersHeld(rows, 'T'), [])
  equal(blockerRows('bo', 'S', all)[0].entity.eid == rows[0].entity.eid, false)
  equal(blockersSpace(blockers('S')), 'S')
})

test('the read asks the space’s connections, links and needs, and the logos', async () => {
  let rows: Record<string, Bundle[]> = {
    connection: [{
      entity: { eid: 'c' },
      connection: { integration: 'gmail', status: 'needed' },
      directions: { body: 'Sign in as the church.' },
    }],
    edge: [{
      entity: { eid: 'e' },
      edge: { from: 'mail', to: 'c' },
      uses: {},
    }],
    need: [{ entity: { eid: 'n' }, need: { space: 'S', of: 'payments' } }],
    integration: [{
      entity: { eid: 'i' },
      integration: { name: 'gmail', title: 'Gmail', logo: '<svg/>' },
    }],
  }
  let asks: string[] = []
  let read = (q: string) => {
    asks.push(q)
    let [, comp] = q.match(/^\.(\w+)/)!
    return Promise.resolve(rows[comp] ?? [])
  }
  let all = await blockersRead(
    read as never,
    { eid: 'S', slug: 'grove', seller: null },
    Promise.resolve(asked().apps),
    'Stripe',
  )
  equal(all.map((b) => [b.title, b.logo, b.directions]), [
    ['Connect Stripe', undefined, undefined],
    [
      'Connect Gmail',
      'data:image/svg+xml,%3Csvg%2F%3E',
      'Sign in as the church.',
    ],
  ])
  equal(asks.length, 4)
})

let two: Blocker[] = [
  {
    request: 'n',
    of: 'payments',
    title: 'Connect Stripe',
    unblocks: ['Give'],
    state: 'unstarted',
    href: '/manage/grove/selling',
    directions: 'Apply for **nonprofit** pricing.',
  },
  {
    request: 'c',
    of: 'connection',
    title: 'Connect Gmail',
    unblocks: ['Mail'],
    state: 'needed',
    href: '/manage/grove/connections#c',
  },
]

let html = (open?: true | string) => renderToString(blockersCard(two, open))

test('no blockers draw no card', () => {
  equal(blockersCard([]), null)
})

test('the card is shut, open, or open at one step, as its address says', () => {
  let { document } = parseHTML(`<body>${html()}</body>`)
  equal(document.querySelector('.Setup')!.hasAttribute('open'), false)
  equal(document.querySelector('.Setup_Count')!.textContent, '2')
  let open = parseHTML(`<body>${html('c')}</body>`).document
  equal(open.querySelector('.Setup')!.hasAttribute('open'), true)
  equal(
    [...open.querySelectorAll('details[data-blocker][open]')].map((d) => d.id),
    [stepId('c')],
  )
  equal(
    parseHTML(`<body>${html(true)}</body>`).document
      .querySelectorAll('details[data-blocker][open]').length,
    0,
  )
})

test('a step says what it holds up, its asker’s directions and where it is done', () => {
  let { document } = parseHTML(`<body>${html('n')}</body>`)
  let step = document.getElementById(stepId('n'))!
  equal(step.querySelector('.Setup_Unblocks')!.textContent, 'Needed by Give')
  equal(
    step.querySelector('.Setup_Directions strong')!.textContent,
    'nonprofit',
  )
  equal(
    step.querySelector('.Setup_Detail > .Button-go')!.getAttribute('href'),
    '/manage/grove/selling',
  )
  equal(
    document.getElementById(stepId('c'))!.querySelector('.Setup_Directions'),
    null,
  )
})

// A page holding the slot, its window's address and the tab's graph.
let page = (href: string) => {
  let view = { space: 'S', slug: 'grove', person: 'ada' }
  let { document } = parseHTML(
    `<html><body>${renderToString(blockersSlot(view))}</body></html>`,
  )
  let win = {
    location: { href },
    history: {
      state: { kept: 1 },
      replaceState(state: unknown, _: string, to: string) {
        win.history.state = state as { kept: number }
        win.location.href = to
      },
    },
  }
  let g = fixture(() => Promise.resolve([]))
  let slot = document.querySelector<HTMLElement>('[data-blockers]')!
  let stop = bindBlockers(slot, g, win as never)
  let set = (all: Blocker[]) =>
    g.set(blockers('S'), blockerRows('ada', 'S', all))
  return { document, win, g, slot, stop, set }
}

// A fold turned. linkedom has no capture phase, so the toggle a browser
// sends down to the slot is sent up to it here.
let toggle = (el: Element, open: boolean) => {
  if (open) el.setAttribute('open', '')
  else el.removeAttribute('open')
  let { Event } = el.ownerDocument.defaultView!
  el.dispatchEvent(new Event('toggle', { bubbles: true }))
}

test('the card comes with its rows and goes with the last of them', () => {
  let p = page('https://yaks.app/grove')
  equal(p.slot.querySelector('.Setup'), null)
  p.set(two)
  equal(p.slot.querySelectorAll('.Setup_Item').length, 2)
  p.set(two.slice(1))
  equal(p.slot.querySelector('.Setup_Count')!.textContent, '1')
  p.set([])
  equal(p.slot.querySelector('.Setup'), null)
  p.stop()
  equal(p.g.open, [])
})

test('an address naming a step opens it, and opening folds writes the address', () => {
  let p = page('https://yaks.app/grove/updates?blocker=c')
  p.set(two)
  equal(p.slot.querySelector('details[data-blocker][open]')!.id, stepId('c'))
  toggle(p.slot.querySelector(`#${stepId('c')}`)!, false)
  equal(p.win.location.href, 'https://yaks.app/grove/updates?blockers')
  toggle(p.slot.querySelector(`#${stepId('n')}`)!, true)
  equal(p.win.location.href, 'https://yaks.app/grove/updates?blocker=n')
  toggle(p.slot.querySelector('.Setup')!, false)
  equal(p.win.location.href, 'https://yaks.app/grove/updates')
  equal(p.win.history.state, { kept: 1 })
  // A redraw keeps what the person opened.
  toggle(p.slot.querySelector('.Setup')!, true)
  p.set(two)
  equal(p.slot.querySelector('.Setup')!.hasAttribute('open'), true)
})
