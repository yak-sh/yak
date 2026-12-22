import { derivedEid } from '@yaks/graph/identity'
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
  needDo,
  needWrite,
  opened as openedAt,
  type Pointing,
} from './blockers.ts'
import {
  blockersSlot,
  blockersSteps,
  NEED,
  setupCount,
  stepId,
} from './blockers-view.ts'
import { createElement as h } from 'react'
import { sidecar } from '@yaks/ux/sidecar'
import { SIDECAR, sidecarView } from './sidecar-view.ts'
import { bindBlockers } from './blockers-browser.ts'
import { connectionsDoc } from '@yaks/connections/vocab'
import { dnsHostOf, pointAt } from '@yaks/domains/dns-hosts'
import { domainsDoc } from '@yaks/domains/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { type Bundle, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { secretsDoc } from '@yaks/secrets/vocab'
import { loadVocab, pick, type VocabDoc } from '@yaks/vocab'
import { directoryDoc } from './directory-vocab.ts'
import { platformDoc } from './vocab.ts'
import needsJson from './vocab/needs.vocab.json' with { type: 'json' }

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
  lent: [],
  spaces: new Map([['loved', 'Loved First']]),
  integrations: new Map([['gmail', { title: 'Gmail', logo: 'g.svg' }]]),
  provider: {
    title: 'Stripe',
    bankDebit: 'ACH Direct Debit',
    methods: 'https://pay.example/methods',
  },
  ...over,
})

let titles = (a: Asked) => blockersOf(a).map((b) => [b.title, b.unblocks])
let states = (a: Asked) => blockersOf(a).map((b) => [b.title, b.state])

// Gmail's connection: holding no credential, one its service refused, or one
// it took.
let gmail = (stands: 'unheld' | 'refused' | 'held', directions?: string) => ({
  eid: 'c',
  integration: 'gmail',
  held: stands != 'unheld',
  refused: stands == 'refused',
  ...directions ? { directions } : {},
})

// Locust Grove's setup: payments, then three steps each requiring it.
let program = 'https://www.stripe.com/nonprofit'
let grove = [
  { eid: 'p', of: 'payments', app: 'give' },
  { eid: 'b', of: 'bank_debit', app: 'give', requires: 'p' },
  { eid: 'l', of: 'donation_loan', borrower: 'loved', requires: 'p' },
  {
    eid: 'm',
    of: 'marked',
    title: 'Apply for nonprofit pricing',
    link: program,
    requires: 'p',
  },
]
let ready = { ready: true, submitted: true }

test('a needed or broken connection an app uses for everyone blocks it', () => {
  let uses = [{ app: 'mail', connection: 'c' }]
  equal(titles(asked({ connections: [gmail('unheld')], uses })), [
    ['Connect Gmail', ['Mail']],
  ])
  equal(titles(asked({ connections: [gmail('refused')], uses })), [
    ['Reconnect Gmail', ['Mail']],
  ])
  equal(titles(asked({ connections: [gmail('held')], uses })), [])
})

test('a connection nothing uses, each person connects or only a trashed app uses blocks nothing', () => {
  let connections = [gmail('unheld')]
  for (
    let uses of [
      [],
      [{ app: 'mail', connection: 'c', each: true }],
      [{ app: 'old', connection: 'c' }],
    ]
  ) equal(titles(asked({ connections, uses })), [])
})

test('payments stand where the seller does, done once it can take payments', () => {
  let needs = [{ eid: 'n', of: 'payments', app: 'give' }]
  let at = (seller: Asked['seller']) => states(asked({ needs, seller }))[0]
  equal(at(null), ['Set up Stripe', 'unstarted'])
  equal(at({ ready: false, submitted: false }), [
    'Finish Stripe setup',
    'unfinished',
  ])
  equal(at({ ready: false, submitted: true }), [
    'Finish Stripe setup',
    'reviewing',
  ])
  equal(at(ready), ['Set up Stripe', 'done'])
  equal(at({ ready: false, submitted: false, house: true })[1], 'done')
})

test('each step is done from where its truth lives, and only then', () => {
  let at = (over: Partial<Asked>) =>
    states(asked({ needs: grove, seller: ready, ...over }))
  equal(at({}), [
    ['Set up Stripe', 'done'],
    ['Turn on ACH Direct Debit', 'off'],
    ['Share your donation account with Loved First', 'ungranted'],
    ['Apply for nonprofit pricing', 'unmarked'],
  ])
  equal(
    at({
      seller: { ...ready, bankDebit: true },
      lent: ['loved'],
      needs: grove.map((n) => n.eid == 'm' ? { ...n, done: true } : n),
    }).map(([, state]) => state),
    ['done', 'done', 'done', 'done'],
  )
})

test('a step requiring an undone one waits on it, below the steps to do now', () => {
  let all = blockersOf(asked({
    needs: grove,
    connections: [gmail('unheld')],
    uses: [{ app: 'mail', connection: 'c' }],
  }))
  equal(all.map((b) => [b.title, b.state, b.after]), [
    ['Set up Stripe', 'unstarted', undefined],
    ['Connect Gmail', 'needed', undefined],
    ['Turn on ACH Direct Debit', 'waiting', ['Set up Stripe']],
    ['Share your donation account with Loved First', 'waiting', [
      'Set up Stripe',
    ]],
    ['Apply for nonprofit pricing', 'waiting', ['Set up Stripe']],
  ])
})

test('done steps come first, and a step done before its prerequisite is still done', () => {
  let needs = grove.map((n) => n.eid == 'm' ? { ...n, done: true } : n)
  equal(states(asked({ needs })).map(([t, s]) => `${s} ${t}`), [
    'done Apply for nonprofit pricing',
    'unstarted Set up Stripe',
    'waiting Turn on ACH Direct Debit',
    'waiting Share your donation account with Loved First',
  ])
})

test('each step says what its button does and where it goes', () => {
  equal(
    blockersOf(asked({ needs: grove, seller: ready })).map((b) => [
      b.go,
      b.href,
    ]),
    [
      ['Set up payments', '/manage/grove/selling'],
      ['Open payment methods', 'https://pay.example/methods'],
      ['Share account', undefined],
      ['Mark done', undefined],
    ],
  )
})

test('payments begun and left say what the provider is waiting for, first', () => {
  let pay = (seller: Asked['seller']) =>
    blockersOf(asked({
      needs: [{ eid: 'p', of: 'payments', directions: 'Use the church EIN.' }],
      seller,
    }))[0]
  let due = ['The organization’s tax ID (EIN)', 'A bank account for payouts']
  let begun = pay({ ready: false, submitted: false, due })
  equal([begun.title, begun.state, begun.go, begun.directions], [
    'Finish Stripe setup',
    'unfinished',
    'Continue setup',
    'Stripe is waiting for:\n\n- The organization’s tax ID (EIN)\n- A bank account for payouts\n\nUse the church EIN.',
  ])
  // Sent, with nothing more due, and done: only the asker's directions.
  equal(
    pay({ ready: false, submitted: true, due: [] }).directions,
    'Use the church EIN.',
  )
  equal(
    pay({ ready: true, submitted: true, due }).directions,
    'Use the church EIN.',
  )
})

test('asks for one setup by several apps are one step, each marked need its own', () => {
  let all = blockersOf(asked({
    needs: [
      { eid: 'n1', of: 'payments', app: 'give', directions: 'Apply.' },
      { eid: 'n2', of: 'payments', app: 'mail', directions: 'Apply.' },
      { eid: 'n3', of: 'payments', directions: 'Attach both letters.' },
      { eid: 'm1', of: 'marked', title: 'One' },
      { eid: 'm2', of: 'marked', title: 'Two' },
    ],
  }))
  equal(all.map((b) => [b.request, b.unblocks, b.directions ?? '']), [
    ['n1', ['Give', 'Mail'], 'Apply.\n\nAttach both letters.'],
    ['m1', [], ''],
    ['m2', [], ''],
  ])
})

test('rows round-trip in order, per person and space', () => {
  let all = blockersOf(asked({
    connections: [gmail('unheld', 'Use the church account.')],
    uses: [{ app: 'mail', connection: 'c' }],
    needs: grove,
  }))
  let rows = blockerRows('ada', 'S', all)
  equal(blockersHeld(rows.toReversed(), 'S'), all)
  equal(blockersHeld(rows, 'T'), [])
  equal(blockerRows('bo', 'S', all)[0].entity.eid == rows[0].entity.eid, false)
  equal(blockersSpace(blockers('S')), 'S')
})

test('the read asks the space’s connections, links, needs, grants and domains, then logos and spaces', async () => {
  let rows: Record<string, Bundle[]> = {
    connection: [{
      entity: { eid: 'c' },
      connection: { integration: 'gmail' },
      secret: { name: 'connection:c' },
      directions: { body: 'Sign in as the church.' },
    }],
    edge: [{
      entity: { eid: 'e' },
      edge: { from: 'mail', to: 'c' },
      uses: {},
    }],
    need: [
      { entity: { eid: 'n' }, need: { space: 'S', of: 'payments' } },
      {
        entity: { eid: 'l' },
        need: { space: 'S', of: 'donation_loan', borrower: 'B' },
      },
      {
        entity: { eid: 'm' },
        need: { space: 'S', of: 'marked', title: 'Apply' },
        done: { at: 'x', by: 'ada' },
      },
    ],
    donation_loan: [{
      entity: { eid: 'd' },
      donation_loan: { lender: 'S', borrower: 'B' },
    }],
    integration: [{
      entity: { eid: 'i' },
      integration: { name: 'gmail', title: 'Gmail', logo: '<svg/>' },
    }],
    entity: [{ entity: { eid: 'B' }, space: { slug: 'loved' } }],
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
    { title: 'Stripe' },
  )
  equal(all.map((b) => [b.title, b.state, b.logo, b.directions]), [
    ['Share your donation account with loved', 'done', undefined, undefined],
    ['Apply', 'done', undefined, undefined],
    ['Set up Stripe', 'unstarted', undefined, undefined],
    [
      'Connect Gmail',
      'needed',
      'data:image/svg+xml,%3Csvg%2F%3E',
      'Sign in as the church.',
    ],
  ])
  equal(asks.length, 8)
})

test('a press marks a marked step done or grants a loan, and nothing else', async () => {
  let did: unknown[] = []
  let need = (of: Record<string, string>) => ({
    read: () => Promise.resolve([{ entity: { eid: 'n' }, need: of }]),
    mark: (
      n: string,
      done: unknown,
    ) => (did.push(['mark', n, done]), Promise.resolve()),
    lend: (b: string) => (did.push(['lend', b]), Promise.resolve()),
  })
  await needDo(need({ of: 'marked' }), 'S', 'ada', 'n', 'now')
  await needDo(need({ of: 'donation_loan', borrower: 'B' }), 'S', 'ada', 'n')
  equal(did, [['mark', 'n', { at: 'now', by: 'ada' }], ['lend', 'B']])
  for (let  of of[{ of: 'payments' }, null]) {
    let refused = await needDo(
      {
        ...need(of ?? {}),
        read: () =>
          Promise.resolve(of ? [{ entity: { eid: 'n' }, need: of }] : []),
      },
      'S',
      'ada',
      'n',
    ).then(() => '', (e: Error) => e.message)
    equal(refused.length > 0, true)
  }
  equal(
    needWrite([{
      entity: { eid: 'w' },
      need_request: { space: 'S', need: 'n' },
    }]),
    {
      space: 'S',
      need: 'n',
    },
  )
  equal(needWrite([{ entity: { eid: 'w' }, need: { space: 'S' } }]), undefined)
})

let four = blockersOf(asked({ needs: grove, seller: ready }))
  .map((b) => b.of == 'payments' ? { ...b, directions: 'Use the **EIN**.' } : b)

let html = (all: Blocker[], open?: true | string, finished?: string) =>
  parseHTML(
    `<body>${renderToString(blockersSteps(all, open, { finished }))}</body>`,
  )
    .document

test('no steps, or every step done with nobody just finishing, draw nothing', () => {
  equal(blockersSteps([]), null)
  equal(blockersSteps(four.map((b) => ({ ...b, state: 'done' }))), null)
})

test('the tab says how far the person is, and the pane opens on the next step to do', () => {
  equal(setupCount(four), { done: 1, of: 4 })
  equal(html(four).querySelectorAll('details[data-blocker][open]').length, 0)
  let open = (to: true | string) =>
    [...html(four, to).querySelectorAll('details[data-blocker][open]')]
      .map((d) => d.id)
  equal(open(true), [stepId('b')])
  equal(open('m'), [stepId('m')])
})

test('a done step is checked and shut, a waiting one has no button', () => {
  let doc = html(blockersOf(asked({ needs: grove })), true)
  let done = html(four).querySelector('[data-blocker="p"]')!
  equal(done.tagName, 'DIV')
  equal(!!done.querySelector('.Setup_Check'), true)
  let waiting = doc.getElementById(stepId('b'))!
  equal(
    waiting.querySelector('.Setup_Unblocks')!.textContent,
    'After Set up Stripe',
  )
  equal(waiting.querySelector('.Button'), null)
  // The page a step outside yaks.app is done on shows while it waits.
  equal(
    doc.getElementById(stepId('m'))!.querySelector('.Button')!.textContent,
    'Open stripe.com',
  )
})

test('a step that opens is named by its own address, a done one is not', () => {
  let doc = html(four, true)
  let names = [...doc.querySelectorAll('.Setup_Name')].map((n) => [
    n.textContent,
    n.getAttribute('href'),
  ])
  equal(names, [
    ['Set up Stripe', null],
    ['Turn on ACH Direct Debit', '/grove?blocker=b'],
    ['Share your donation account with Loved First', '/grove?blocker=l'],
    ['Apply for nonprofit pricing', '/grove?blocker=m'],
  ])
})

test('a step’s button sits in its pane: a link where it is done, or a press', () => {
  let doc = html(four, true)
  let go = (id: string) =>
    doc.getElementById(stepId(id))!
      .querySelector('.Setup_Detail > .Button')!
  equal(go('b').textContent, 'Open payment methods')
  equal(go('b').getAttribute('target'), '_blank')
  equal(go('l').getAttribute(NEED), 'l')
  equal(go('l').textContent, 'Share account')
  equal(go('m').textContent, 'Open stripe.com')
  equal(go('m').getAttribute('href'), program)
  equal(go('m').getAttribute('target'), '_blank')
  equal(go('m').nextElementSibling!.textContent, 'Mark done')
  let pay = html(blockersOf(asked({ needs: grove })), true)
  equal(
    pay.querySelector('.Setup_Directions')?.textContent ?? null,
    null,
  )
  equal(
    pay.getElementById(stepId('p'))!.querySelector('.Button')!
      .getAttribute('href'),
    '/manage/grove/selling',
  )
})

test('every step done just now says the space is set up', () => {
  let doc = html(
    four.map((b) => ({ ...b, state: 'done' })),
    undefined,
    'Grove',
  )
  equal(doc.querySelector('.Setup_Title')!.textContent, 'Grove is set up')
  equal(doc.querySelector('.Setup')!.className.includes('Setup-done'), true)
})

// A page holding the slot and the side-car, its window's address and the
// tab's graph, its timers run when the test says.
let page = (href: string) => {
  let view = { space: 'S', slug: 'grove', title: 'Grove', person: 'ada' }
  let { document } = parseHTML(
    `<html><body><p id=page>Page</p>${
      renderToString(
        h(
          'div',
          null,
          blockersSlot(view),
          sidecarView({ person: 'ada', apex: 'yaks.app' }),
        ),
      )
    }</body></html>`,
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
  let g = fixture((b) => Promise.resolve(b))
  let slot = document.querySelector<HTMLElement>('[data-blockers]')!
  let pane = document.querySelector<HTMLElement>('[data-pane="setup"]')!
  let tab = document.querySelector<HTMLElement>('[data-item="setup"]')!
  let car = sidecar(document.getElementById(SIDECAR)!)
  let timers: (() => void)[] = []
  let stop = bindBlockers(slot, g, win as never, (go) => timers.push(go))
  let set = (all: Blocker[]) =>
    g.set(blockers('S'), blockerRows('ada', 'S', all))
  return { document, win, g, slot, pane, tab, car, stop, set, timers }
}

// A fold turned. linkedom has no capture phase, so the toggle a browser
// sends down to the slot is sent up to it here.
let toggle = (el: Element, open: boolean) => {
  if (open) el.setAttribute('open', '')
  else el.removeAttribute('open')
  let { Event } = el.ownerDocument.defaultView!
  el.dispatchEvent(new Event('toggle', { bubbles: true }))
}

let undone = blockersOf(asked({
  needs: grove,
  connections: [gmail('unheld')],
  uses: [{ app: 'mail', connection: 'c' }],
}))
let opened = (p: ReturnType<typeof page>) =>
  p.pane.querySelector<HTMLElement>('details[data-blocker][open]')?.dataset
    .blocker
let ticked = (p: ReturnType<typeof page>) =>
  [...p.pane.querySelectorAll<HTMLElement>('.Setup_Item-fresh [data-blocker]')]
    .map((d) => d.dataset.blocker)

test('a step done while shown ticks, and the next one opens by itself', () => {
  let p = page('https://yaks.app/grove?blocker=p')
  p.set(undone)
  equal(opened(p), 'p')
  p.set(blockersOf(asked({
    needs: grove,
    seller: ready,
    connections: [gmail('unheld')],
    uses: [{ app: 'mail', connection: 'c' }],
  })))
  equal(ticked(p), ['p'])
  equal(opened(p), 'b')
  equal(p.tab.querySelector('.Sidecar_Of')!.textContent, '1/5')
  p.stop()
  equal(p.g.open, [])
  equal([p.tab.hidden, p.car.state().open], [true, undefined])
})

test('a connection that leaves the rows once connected stays, checked', () => {
  let p = page('https://yaks.app/grove')
  p.set(undone)
  p.set(undone.filter((b) => b.of != 'connection'))
  equal(ticked(p), ['c'])
  equal(p.pane.querySelectorAll('.Setup_Item').length, 5)
})

test('the last step done says the space is set up, then the tab goes', () => {
  let p = page('https://yaks.app/grove')
  let last = four.map((b) =>
    b.request == 'm' ? b : { ...b, state: 'done' as const }
  )
  p.set(last)
  equal(p.pane.querySelector('.Setup-done'), null)
  p.set(four.map((b) => ({ ...b, state: 'done' })))
  equal(p.pane.querySelector('.Setup_Title')!.textContent, 'Grove is set up')
  p.timers.forEach((go) => go())
  equal([p.pane.querySelector('.Setup'), p.tab.hidden], [null, true])
})

test('a press does its step through the tab’s graph', async () => {
  let p = page('https://yaks.app/grove?blocker=l')
  p.set(four)
  let go = p.pane.querySelector<HTMLButtonElement>(`[${NEED}="l"]`)!
  let { Event } = p.document.defaultView!
  go.dispatchEvent(new Event('click', { bubbles: true }))
  await Promise.resolve()
  equal(p.g.wrote.map((w) => w[0].need_request), [{ space: 'S', need: 'l' }])
})

test('a tap on a step’s name opens it in place, not its page', () => {
  let p = page('https://yaks.app/grove?blocker=b')
  p.set(four)
  let step = p.pane.querySelector(`#${stepId('l')}`)!
  let { Event } = p.document.defaultView!
  let tap = new Event('click', { bubbles: true, cancelable: true })
  step.querySelector('.Setup_Name')!.dispatchEvent(tap)
  equal([tap.defaultPrevented, step.hasAttribute('open')], [true, true])
})

test('an address naming a step opens it, and opening folds writes the address', () => {
  let p = page('https://yaks.app/grove/updates?blocker=m')
  p.set(four)
  equal(opened(p), 'm')
  toggle(p.pane.querySelector(`#${stepId('m')}`)!, false)
  equal(p.win.location.href, 'https://yaks.app/grove/updates?blockers')
  toggle(p.pane.querySelector(`#${stepId('l')}`)!, true)
  equal(p.win.location.href, 'https://yaks.app/grove/updates?blocker=l')
  p.car.move({ type: 'close' })
  equal(p.win.location.href, 'https://yaks.app/grove/updates')
  equal(p.win.history.state, { kept: 1 })
  // A redraw keeps what the person opened.
  p.car.move({ type: 'tab', name: 'setup' })
  p.set(four)
  equal([p.car.state().open, p.pane.hidden], ['setup', false])
})

test('an app called what the space is goes unnamed in what a step holds up', () => {
  equal(
    titles(asked({ space: { slug: 'grove', title: 'Give' }, needs: grove })),
    [
      ['Set up Stripe', []],
      ['Turn on ACH Direct Debit', []],
      ['Share your donation account with Loved First', []],
      ['Apply for nonprofit pricing', []],
    ],
  )
})

test('the pane opened by its tab opens on the next step that can be done', () => {
  let p = page('https://yaks.app/grove')
  p.set(four)
  equal([p.tab.hidden, p.pane.hidden], [false, true])
  p.car.move({ type: 'tab', name: 'setup' })
  equal([p.pane.hidden, opened(p)], [false, 'b'])
  equal(p.win.location.href, 'https://yaks.app/grove?blockers')
})

test('a link opens the pane on its step, and a press elsewhere shuts it', () => {
  let p = page('https://yaks.app/grove?blocker=m')
  p.set(four)
  equal([p.car.state().open, opened(p)], ['setup', 'm'])
  let { Event } = p.document.defaultView!
  p.document.getElementById('page')!.dispatchEvent(
    new Event('pointerdown', { bubbles: true }),
  )
  equal([p.car.state().open, p.pane.hidden], [undefined, true])
  equal(p.win.location.href, 'https://yaks.app/grove')
})

test('a page opened with nothing named leaves the pane shut', () => {
  let p = page('https://yaks.app/grove')
  p.set(four)
  equal([p.car.state().open, p.pane.hidden], [undefined, true])
})

// A domain attachment's step, as the host reads it live.
let pointing = (over: Partial<Pointing> = {}): Pointing => ({
  name: 'www.grove.org',
  app: 'give',
  live: false,
  pending: ['The CNAME record has not been found yet.'],
  records: [{ type: 'CNAME', name: 'www', value: 'origin.saas.yaks.app' }],
  directions: 'Sign in to GoDaddy.',
  dns: { title: 'GoDaddy', page: 'https://dcc.godaddy.com/control/portfolio' },
  ...over,
})
let site = (domains: Map<string, Pointing>) =>
  blockersOf(asked({
    domains,
  }))

test('a domain is a step until it is live, written for its DNS provider', () => {
  let [step] = site(new Map([['h', pointing()]]))
  equal(step, {
    request: 'h',
    of: 'domain',
    address: '/grove?blocker=h',
    title: 'Add www.grove.org’s DNS records',
    unblocks: ['Give'],
    why: [{
      does: 'Makes Give open at www.grove.org.',
      who: 'Someone who can sign in to the GoDaddy account for www.grove.org.',
      skipped:
        'www.grove.org won’t open Give. Its yaks.app address keeps working.',
    }],
    state: 'unpointed',
    directions:
      'Still waiting:\n\n- The CNAME record has not been found yet.\n\nSign in to GoDaddy.',
    records: [{ type: 'CNAME', name: 'www', value: 'origin.saas.yaks.app' }],
    go: 'Open GoDaddy',
    href: 'https://dcc.godaddy.com/control/portfolio',
  })
  let unknown = site(
    new Map([['h', pointing({ dns: undefined, app: undefined })]]),
  )
  equal([unknown[0].go, unknown[0].href, unknown[0].unblocks], [
    'Open Domains',
    '/manage/grove/domains',
    [],
  ])
  equal(site(new Map([['h', pointing({ live: true })]]))[0].state, 'done')
  // In the trash or gone, it holds nothing up.
  equal(site(new Map()), [])
})

test('a domain’s records sit in its pane, each name and value to copy', () => {
  let doc = html(site(new Map([['h', pointing()]])), true)
  let pane = doc.getElementById(stepId('h'))!
  equal(
    [...pane.querySelectorAll('.Setup_Records .Copy_Text')].map((c) =>
      c.textContent
    ),
    ['www', 'origin.saas.yaks.app'],
  )
  equal(
    pane.querySelector('.Setup_State, .State')!.textContent,
    'Not live yet',
  )
  equal(
    pane.querySelector('.Setup_Detail > .Button')!.getAttribute('target'),
    '_blank',
  )
})

test('a domain step’s own address opens it', () => {
  let all = site(new Map([['h', pointing()]]))
  let doc = html(all, openedAt(all[0].address))
  equal(
    doc.querySelector('details[data-blocker][open]')?.id,
    stepId('h'),
  )
})

test('a bare domain is a step only where its provider takes a record there', () => {
  let steps = (ns: string) => {
    let host = dnsHostOf([ns])
    let { records } = pointAt(
      [
        { type: 'CNAME', name: 'grove.org', value: 'origin.saas.yaks.app' },
        { type: 'TXT', name: '_check.grove.org', value: 'token' },
      ],
      'grove.org',
      host,
    )
    let dns = host && { title: host.title, page: host.page('grove.org') }
    return site(new Map([['h', pointing({ records, dns })]])).length
  }
  // One that takes it, one that forwards instead, and one nobody knows.
  equal(
    ['ada.ns.cloudflare.com', 'ns51.domaincontrol.com', 'ns1.example.net']
      .map(steps),
    [1, 0, 0],
  )
})

// The directory's words the read asks for, and a space with a domain of every
// standing, in a graph in memory.
let words = loadVocab([
  edgeDoc,
  secretsDoc,
  pick(connectionsDoc, ['connection', 'uses', 'refused', 'why']),
  pick(platformDoc, ['app', 'space', 'hostname']),
  pick(directoryDoc, ['trashed', 'donation_loan']),
  needsJson as VocabDoc,
  pick(domainsDoc, ['domain_order', 'domain_refused']),
], [edgeKeywords])
let [home, oak, give, old] = [mint(), mint(), mint(), mint()]
let attached = (
  name: string,
  serves: string,
  stage = 'pending',
  more: Record<string, unknown> = {},
) => ({
  entity: { eid: mint() },
  hostname: { name, serves, stage },
  ...more,
})
let domains = {
  again: attached('again.org', give),
  lost: attached('lost.org', home, 'error'),
  www: attached('www.grove.org', give),
  live: attached('live.org', home, 'active'),
  binned: attached('binned.org', home, 'pending', { trashed: {} }),
  left: attached('left.org', old),
  bought: attached('bought.org', give),
  under: attached('shop.bought.org', give),
  ours: attached('grove.yaks.app', home),
  theirs: attached('oak.org', oak),
}
let order = (name: string, more: Record<string, unknown> = {}) => ({
  entity: { eid: mint() },
  domain_order: { name, space: home },
  ...more,
})
let directory = graph({ vocab: words, storage: ram(words) })
await directory.apply([
  { entity: { eid: home }, space: { slug: 'grove' } },
  { entity: { eid: oak }, space: { slug: 'oak' } },
  { entity: { eid: give }, app: { space: home, slug: 'give' } },
  { entity: { eid: old }, app: { space: home, slug: 'old' }, trashed: {} },
  ...Object.values(domains),
  order('bought.org'),
  // An order that fell through leaves the name the person's own.
  order('again.org', { domain_refused: { why: 'taken' } }),
  // The rows attaching once filed neither make a step nor add one.
  ...[domains.live, domains.www].map((h) => ({
    entity: { eid: mint() },
    need: { space: home, of: 'domain', hostname: h.entity.eid },
  })),
], { trusted: true })

test('a step for each domain serving the space that is not live yet', async () => {
  let names = new Map(
    Object.values(domains).map((d) => [d.entity.eid, d.hostname.name]),
  )
  let all = await blockersRead(
    async (q) => await directory.read(q),
    { eid: home, slug: 'grove', seller: null },
    [
      { eid: give, title: 'Give' },
      { eid: old, title: 'Old', trashed: { at: 'x' } },
    ],
    { title: 'Stripe' },
    {},
    (eids) =>
      Promise.resolve(
        new Map(eids.map((eid) => [
          eid,
          pointing({ name: names.get(eid), app: undefined }),
        ])),
      ),
  )
  equal(
    all.map((b) => [b.title, b.request]),
    [
      ...[domains.again, domains.lost, domains.www].map((d) => [
        `Add ${d.hostname.name}’s DNS records`,
        d.entity.eid,
      ]),
      ['Send grove.org to www.grove.org', derivedEid('forward|grove.org')],
    ],
  )
})

test('the bare name is sent to www only once www serves', async () => {
  let asked: [string, boolean][] = []
  let read = async (live: boolean, done: boolean) => {
    let all = await blockersRead(
      async (q) => await directory.read(q),
      { eid: home, slug: 'grove', seller: null },
      [{ eid: give, title: 'Give' }],
      { title: 'Stripe' },
      {},
      (eids) =>
        Promise.resolve(
          new Map(eids.map((eid) => [eid, pointing({ live })])),
        ),
      (bare, live) => {
        asked.push([bare, live])
        return Promise.resolve({ done, directions: 'Forward it.' })
      },
    )
    return all.find((b) => b.of == 'forward')!
  }
  let waiting = await read(false, false)
  equal([waiting.state, waiting.after, waiting.unblocks], [
    'waiting',
    ['Add www.grove.org’s DNS records'],
    ['Give'],
  ])
  equal(
    waiting.directions!.startsWith('Do this once www.grove.org is live'),
    true,
  )
  let open = await read(true, false)
  equal([open.state, open.after, open.directions], [
    'unforwarded',
    undefined,
    'Forward it.',
  ])
  equal((await read(true, true)).state, 'done')
  equal(asked, [
    ['grove.org', false],
    ['grove.org', true],
    ['grove.org', true],
  ])
})

test('a domain’s records tick in its pane as they arrive, and say what comes next once all have', () => {
  let cname = { type: 'CNAME', name: 'www', value: 'origin.saas.yaks.app' }
  let txt = { type: 'TXT', name: '_cf-custom-hostname.www', value: 'token' }
  let drawn = (
    records: { found: boolean; type: string; name: string; value: string }[],
  ) =>
    html(site(new Map([['h', pointing({ records })]])), true)
      .getElementById(stepId('h'))!
  let some = drawn([{ ...cname, found: true }, { ...txt, found: false }])
  equal(some.querySelectorAll('.Setup_Check').length, 1)
  equal(some.querySelector('.Setup_Waiting'), null)
  let all = drawn([{ ...cname, found: true }, { ...txt, found: true }])
  equal(
    all.querySelector('.Setup_Waiting')!.textContent,
    'We are finishing up. Nothing more to do.',
  )
})

test('each record in a domain’s pane says what it is for', () => {
  let records = [
    {
      purpose: 'Makes www.grove.org show your yaks.app site.',
      type: 'CNAME',
      name: 'www',
      value: 'origin.saas.yaks.app',
    },
    {
      purpose: 'Lets yaks.app confirm that you control www.grove.org.',
      type: 'TXT',
      name: '_cf-custom-hostname.www',
      value: 'token',
    },
  ]
  let doc = html(site(new Map([['h', pointing({ records })]])), true)
  equal(
    [...doc.querySelectorAll('.Setup_Records .Setup_Name')].map((n) =>
      n.textContent
    ),
    [
      'Makes www.grove.org show your yaks.app site.',
      'Lets yaks.app confirm that you control www.grove.org.',
    ],
  )
})

test('a connection step says why in the asker’s words, and what access is asked for', () => {
  let facebook = {
    name: 'facebook',
    title: 'Facebook',
    hosts: [],
    broker: { name: 'nango', integration: 'facebook', managed: true },
    scopes: ['email', 'read'],
    scope_labels: { read: 'Read the Page’s posts', post: 'Post to the Page' },
  }
  let of = (why?: { does: string }) =>
    blockersOf(asked({
      connections: [{
        ...gmail('unheld'),
        integration: 'facebook',
        scopes: ['read', 'post'],
      }],
      uses: [{ app: 'mail', connection: 'c', why }],
      integrations: new Map([['facebook', {
        title: 'Facebook',
        of: facebook,
      }]]),
    }))
  let [said] = of({ does: 'Copies the Page’s posts to the news.' })
  equal(said.why!.map((r) => r.does), ['Copies the Page’s posts to the news.'])
  equal(said.access, [
    'See the account’s email address',
    'Read the Page’s posts',
    'Post to the Page',
  ])
  let doc = html([said], true)
  let pane = doc.querySelector('.Setup_Detail')!.textContent!
  for (let words of [said.why![0].skipped!, ...said.access!]) {
    equal(pane.includes(words), true)
  }
  // An ask nobody gave a reason still answers each question.
  let [bare] = of()
  equal(
    [bare.why![0].does, bare.why![0].who, bare.why![0].skipped].every(Boolean),
    true,
  )
})

test('every step yaks.app knows how to tell is done says why', () => {
  let all = blockersOf(asked({
    needs: grove,
    connections: [gmail('unheld')],
    uses: [{ app: 'mail', connection: 'c' }],
  }))
  equal(
    all.filter((b) => !b.why?.length).map((b) => b.of),
    ['marked'],
  )
})
