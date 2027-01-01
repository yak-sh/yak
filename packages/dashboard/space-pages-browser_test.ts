import { clock, equal, test } from '@yaks/testing'
import process from 'node:process'
import type { Bundle } from '@yaks/graph'
import { WriteRefused } from '@yaks/client'
import {
  bindSpace,
  domainDestinationChanged,
  RESTS,
} from './space-pages-browser.ts'
import { SAVE_THROUGH, type SavingForm } from './page-parts.ts'
import {
  accountRows,
  domainAccounts,
  domainOffers,
  domainRows,
  domainSuggestions,
  offerRows,
  settingsEid,
  settingsRow,
  spaceDomains,
  spaceSettings,
  suggestionRows,
} from './space-pages.ts'
import { graph } from './page-graph_fixture_test.ts'
import {
  domain,
  held,
  lines,
  page,
  settings,
  SPACE,
  spaceView,
} from './space-pages_fixture_test.ts'
import type { SpacePage } from './space-pages-view.ts'
import type { SpaceChoice } from '@yaks/ui/space-pick'

// A space page bound to a page graph holding `rows`, each write answered by
// `answer`.
let bound = (
  {
    on = 'settings' as SpacePage,
    rows = held(),
    answer = ok,
    posted = (_: HTMLFormElement) => Promise.resolve(Response.json({})),
    spaces = [] as SpaceChoice[],
    time = clock(),
  } = {},
) => {
  let root = page(spaceView(on, { spaces }), rows)
  let g = graph(answer)
  for (let [line, kept] of lines(rows)) g.set(line, kept)
  let went: string[] = []
  bindSpace(root, g, (to) => went.push(to), posted, time)
  let save = (fields: Record<string, string | string[]>) => {
    let body = new FormData()
    for (let [k, v] of Object.entries(fields)) {
      for (let one of [v].flat()) body.append(k, one)
    }
    return root.querySelector<SavingForm>('form[data-save]')![SAVE_THROUGH]!(
      body,
    )
  }
  let submit = (form: Element) =>
    form.dispatchEvent(
      new (root.ownerDocument.defaultView!).Event('submit', {
        bubbles: true,
        cancelable: true,
      }),
    )
  return { root, g, save, submit, went, time }
}
let ok = (b: Bundle[]) => Promise.resolve(b)
let said = (words: string) => (b: Bundle[]) =>
  Promise.resolve(b.map(({ entity, ...comps }) => {
    let [[word, value]] = Object.entries(comps)
    return { entity, [word]: { ...value as object, said: words } }
  }))
let refused = (message: string) => (b: Bundle[]) =>
  Promise.reject(new WriteRefused(b, { error: 'arguments', message } as never))
let acts = (g: ReturnType<typeof bound>['g']) =>
  g.wrote.map((b) =>
    b.map(({ entity, ...comps }) =>
      entity.eid == settingsEid(SPACE) ? { eid: entity.eid, ...comps } : comps
    )
  )
let tick = () => new Promise((go) => setTimeout(go))
let shown = (root: HTMLElement, selector: string) =>
  [...root.querySelectorAll(selector)].filter((n) => !n.hasAttribute('hidden'))
    .map((n) => n.textContent)

test('Settings save the space’s settings through the graph, and a new address moves the page there', async () => {
  let { g, save } = bound()
  let out = await save({
    title: ' Family ',
    space: 'ada',
    home: '',
  })
  equal(out, undefined)
  equal(acts(g), [[{
    eid: settingsEid(SPACE),
    spaceSettings: {
      space: SPACE,
      title: 'Family',
      slug: 'ada',
      home: '',
    },
  }]])
  let moving = bound({
    answer: (b) => {
      moving.g.set(spaceSettings(SPACE), [
        settingsRow(SPACE, settings({ slug: 'ridge' })),
      ])
      return Promise.resolve(b)
    },
  })
  equal(await moving.save({ space: 'Ridge' }), {
    to: '/manage/ridge/settings',
  })
})

test('a setting the door refuses is said on the Save bar', async () => {
  let { save } = bound({ answer: refused('That address is taken.') })
  equal(
    await save({ space: 'taken' }).catch((e) => e.message),
    'That address is taken.',
  )
})

test('a space renamed elsewhere is drawn again without a reload', () => {
  let { root, g } = bound()
  g.set(spaceSettings(SPACE), [
    settingsRow(SPACE, settings({ title: 'Ridge' })),
  ])
  equal(
    root.querySelector<HTMLInputElement>('[name=title]')?.value,
    'Ridge',
  )
})

test('Turn off writes the space without face recognition', async () => {
  let { root, g } = bound({
    rows: held({ s: settings({ faceRecognition: true }) }),
  })
  root.querySelector<HTMLElement>('[data-faces-off]')!.click()
  await tick()
  equal(acts(g), [[{
    eid: settingsEid(SPACE),
    spaceSettings: { space: SPACE, faceRecognition: false },
  }]])
})

test('Remove logo writes the space without one', async () => {
  let { root, g } = bound({
    rows: held({ s: settings({ logo: '/logo.png' }) }),
  })
  root.querySelector<HTMLElement>('[data-unlogo]')!.click()
  await tick()
  equal(acts(g), [[{
    eid: settingsEid(SPACE),
    spaceSettings: { space: SPACE, logo: null },
  }]])
})

test('a chosen logo is sent in place and said under it, and a refusal says why', async () => {
  let sent: string[] = []
  let answers = [
    Response.json({ say: 'Saved.', to: '/manage/ada/settings' }),
    Response.json({ say: 'that picture does not open', no: true }, {
      status: 400,
    }),
  ]
  let { root, submit, went } = bound({
    posted: (form) => (
      sent.push(form.getAttribute('action')!), Promise.resolve(answers.shift()!)
    ),
  })
  // The chosen file is let go of as it is sent (linkedom has no reset).
  let cleared = 0
  let logo = () =>
    Object.assign(root.querySelector('form[data-logo]')!, {
      reset: () => cleared++,
    })
  submit(logo())
  equal(shown(root, '[data-said]'), ['Uploading…'])
  await tick()
  equal(shown(root, '[data-said]'), ['Saved.'])
  submit(logo())
  await tick()
  equal(shown(root, '[data-error-text]'), ['that picture does not open'])
  equal(sent, ['/manage/ada/settings?logo', '/manage/ada/settings?logo'])
  equal(cleared, 2)
  equal(went, [])
})

test('a domain pointed or offered to a space picked is written as its act, and what it came to said beside it', async () => {
  let { root, g, submit } = bound({
    on: 'domains',
    rows: held({ domains: [domain()] }),
    answer: said('Offered to oak.'),
    spaces: [
      { eid: 'e-given', slug: 'given', title: 'Given Grace', note: 'Yours' },
      { eid: 'e-oak', slug: 'oak', title: 'Oak Studio', note: 'Bo’s' },
    ],
  })
  let point = root.querySelector('[data-domain-target]')!
  submit(point)
  await tick()
  let offer = root.querySelector('[data-domain-transfer]')!
  for (let o of offer.querySelectorAll('option')) {
    o.toggleAttribute('selected', o.getAttribute('value') == 'oak')
  }
  submit(offer)
  await tick()
  equal(acts(g), [
    [{ pointDomain: { space: SPACE, name: 'ada.test', destination: '' } }],
    [{ offerDomain: { space: SPACE, name: 'ada.test', to: 'oak' } }],
  ])
  equal(shown(root, '[data-domain-message]'), [
    'Offered to oak.',
    'Offered to oak.',
  ])
})

test('a domain already owned is one field sent to the Operator’s door, which the page leaves for', () => {
  let { root, g, submit } = bound({
    on: 'domains',
    rows: held({
      apps: [{ eid: 'app-recipes', slug: 'recipes', title: 'Recipes' }],
    }),
  })
  let form = root.querySelector('[data-domain-connect]')!
  equal(
    [
      form.getAttribute('action'),
      form.hasAttribute('data-operator-start'),
      [...form.querySelectorAll('[name]')].map((f) => f.getAttribute('name')),
      form.querySelector('button[type=submit]')!.textContent,
    ],
    ['/manage/ada/operator', true, ['page', 'connect_domain'], 'Connect'],
  )
  equal(root.querySelector('#domain-attach select'), null)
  equal(
    /DNS|record/i.test(root.querySelector('#domain-attach')!.textContent!),
    false,
  )
  // The page's script leaves the form to the browser: nothing is written.
  equal(submit(form), true)
  equal(acts(g), [])
})

test('the domains of a connected account are picked from, less those the space has', () => {
  let { root, g } = bound({
    on: 'domains',
    rows: held({ domains: [domain({ name: 'here.test' })] }),
  })
  equal(root.querySelector('[data-domain-pick]'), null)
  g.set(
    domainAccounts(SPACE),
    accountRows(SPACE, [{
      title: 'Porkbun',
      account: 'ada-porkbun',
      domains: [
        { name: 'here.test' },
        { name: 'oak.test' },
        { name: 'shut.test' },
      ],
    }]),
  )
  let form = root.querySelector('[data-domain-pick]')!
  equal(
    [...form.querySelectorAll('option')].map((o) => o.getAttribute('value')),
    ['oak.test', 'shut.test'],
  )
  equal(form.querySelector('label')!.textContent!.includes('ada-porkbun'), true)
  equal(
    [...form.querySelectorAll('[name]')].map((f) => f.getAttribute('name')),
    ['page', 'connect_in', 'connect_domain'],
  )
  equal(!!root.querySelector('#attach-domain'), true)
})

test('without the Plus plan, attaching a domain says so instead of asking for one', () => {
  let { root } = bound({
    on: 'domains',
    rows: held({ s: settings({ included: false }) }),
  })
  equal(root.querySelector('[data-domain-connect]'), null)
  equal(
    root.querySelector('#domain-attach')!.textContent!.includes('Plus plan'),
    true,
  )
})

test('a domain destination picker names what it chooses and detects changed choices', () => {
  let recipes = { eid: 'app-recipes', slug: 'recipes', title: 'Recipes' }
  let { root } = bound({
    on: 'domains',
    rows: held({ apps: [recipes], domains: [domain()] }),
  })
  let form = root.querySelector<HTMLFormElement>('[data-domain-target]')!
  let select = form.querySelector<HTMLSelectElement>(
    'select[name="destination"]',
  )!
  equal(
    form.querySelector('label')!.textContent,
    'App this address opens',
  )
  equal(
    select.getAttribute('aria-label'),
    'App this address opens for ada.test',
  )
  equal(domainDestinationChanged('', ''), false)
  equal(domainDestinationChanged(recipes.eid, ''), true)
  equal(domainDestinationChanged('', recipes.eid), true)
})

test('a domain keeps the app it opens chosen as the page draws again', () => {
  let recipes = { eid: 'app-recipes', slug: 'recipes', title: 'Recipes' }
  let { root, g } = bound({
    on: 'domains',
    rows: held({ apps: [recipes], domains: [domain()] }),
  })
  let picked = () =>
    [...root.querySelectorAll('[data-domain-target] option[selected]')]
      .map((o) => o.textContent)
  g.set(
    spaceDomains(SPACE),
    domainRows(SPACE, [domain({ destination: recipes.eid })]),
  )
  equal(picked(), ['Recipes'])
  g.set(spaceDomains(SPACE), domainRows(SPACE, [domain()]))
  equal(picked(), ['Unattached'])
})

let pending = domain({
  name: 'shop.oak.test',
  stage: 'pending',
  records: [
    {
      type: 'CNAME',
      name: 'shop.oak.test',
      value: 'origin.saas.yaks.app',
      arrived: true,
    },
    {
      type: 'TXT',
      name: '_cf.shop.oak.test',
      value: 'token',
      arrived: true,
      purpose: 'Lets yaks.app confirm that you control shop.oak.test.',
    },
    {
      type: 'MX',
      name: 'mail.shop.oak.test',
      value: 'mx.test',
      priority: 10,
      mail: true,
    },
  ],
})

test('records to add elsewhere are counted in a line and listed once, each name and value copied', () => {
  let where = { title: 'GoDaddy', page: 'https://dcc.godaddy.com/manage/dns' }
  let { root } = bound({
    on: 'domains',
    rows: held({
      domains: [{
        ...pending,
        where,
        records: pending.records!.map((r) => ({
          ...r,
          arrived: r.type == 'CNAME',
        })),
        email: [
          { use: 'send', at: 'mail.shop.oak.test', on: false },
          { use: 'receive', at: 'mail.shop.oak.test', on: true, waiting: true },
        ],
      }],
    }),
  })
  let row = root.querySelector('[data-owned-domain]')!
  equal(
    ['standing', 'email', 'continue'].map((part) =>
      row.querySelector(`[data-domain-${part}]`)!.textContent
    ),
    [
      'Website: waiting for 1 record at GoDaddy.',
      'Email: receiving on at mail.shop.oak.test, waiting for 1 record at GoDaddy.',
      'Continue with the Operator',
    ],
  )
  let fold = row.querySelector('details[data-domain-adds]')!
  equal(fold.hasAttribute('open'), false)
  equal(fold.querySelector('a')!.getAttribute('href'), where.page)
  equal(row.querySelectorAll('[data-domain-records]').length, 1)
  equal([...fold.querySelectorAll('.Copy_Text')].map((n) => n.textContent), [
    'shop.oak.test',
    'origin.saas.yaks.app',
    '_cf.shop.oak.test',
    'token',
    'mail.shop.oak.test',
    'mx.test',
  ])
  equal(fold.textContent!.includes('MX · priority 10'), true)
})

test('a live domain says its website and email work, with no record and no switch', () => {
  let { root } = bound({
    on: 'domains',
    rows: held({
      domains: [domain({
        name: 'oak.test',
        stage: 'active',
        destination: 'space',
        email: [
          { use: 'send', at: 'oak.test', on: true },
          { use: 'receive', at: 'oak.test', on: true },
        ],
      })],
    }),
  })
  let row = root.querySelector('[data-owned-domain]')!
  equal(
    ['standing', 'email'].map((part) =>
      row.querySelector(`[data-domain-${part}]`)!.textContent
    ),
    ['Website: working.', 'Email: sending and receiving on.'],
  )
  equal(row.querySelector('details'), null)
  equal(
    [...row.querySelectorAll('form')].map((f) =>
      ['target', 'transfer'].find((d) => f.hasAttribute(`data-domain-${d}`))
    ),
    ['target', 'transfer'],
  )
})

test('a domain with every record found, or one still being prepared, asks for none', () => {
  let found = pending.records!.filter((r) => !r.mail)
  let hint = 'One more record for oak.test appears here in a few minutes.'
  let { root } = bound({
    on: 'domains',
    rows: held({
      domains: [
        { ...pending, records: found },
        domain({ name: 'oak.test', stage: 'pending', hint }),
      ],
    }),
  })
  let [done, coming] = root.querySelectorAll('[data-owned-domain]')
  equal(
    [done, coming].map((row) => [
      row.querySelector('[data-domain-standing]')!.textContent,
      row.querySelector('[data-domain-adds]'),
    ]),
    [
      ['We are finishing up. Nothing more to do.', null],
      ['Website: not live yet.', null],
    ],
  )
  equal(coming.textContent!.includes(hint), true)
})

test('a domain connected by its nameservers is one plain line and the way to the Operator, with no record', () => {
  let { root } = bound({
    on: 'domains',
    rows: held({
      domains: [
        domain({
          name: 'oak.test',
          stage: 'pending',
          status: 'Waiting for the nameservers to change at Namecheap.',
        }),
        domain({ name: 'live.test', stage: 'active', destination: 'space' }),
      ],
    }),
  })
  let [waiting, live] = root.querySelectorAll('[data-owned-domain]')
  equal(
    [
      waiting.querySelector('[data-domain-standing]')!.textContent,
      waiting.querySelector('[data-domain-continue]')!.textContent,
      waiting.querySelector('[data-domain-adds]'),
      waiting.querySelector('[data-domain-records]'),
    ],
    [
      'Waiting for the nameservers to change at Namecheap.',
      'Continue with the Operator',
      null,
      null,
    ],
  )
  equal(
    [
      live.querySelector('[data-domain-standing]')!.textContent,
      live.querySelector('[data-domain-continue]'),
      live.querySelector('[data-domain-adds]'),
    ],
    ['Website: working.', null, null],
  )
})

test('a domain whose mail is still being set up says so where its records will be', () => {
  let said = 'Mail at mail.oak.test is being set up.'
  let { root } = bound({
    on: 'domains',
    rows: held({ domains: [domain({ name: 'oak.test', mail: said })] }),
  })
  equal(root.querySelector('[data-domain-mail]')!.textContent, said)
})

test('a domain stuck says what is wrong in a sentence', () => {
  let { root } = bound({
    on: 'domains',
    rows: held({
      domains: [{
        ...pending,
        stage: 'error',
        problem: 'The hostname could not be served yet.',
      }],
    }),
  })
  equal(
    root.querySelector('[data-domain-stage=error]')!.textContent,
    'The hostname could not be served yet.',
  )
})

// The runtime's armed timers, counted around a synchronous act to say how many
// it armed.
let armed = () =>
  process.getActiveResourcesInfo().filter((r) => r == 'Timeout').length

test('a page left open on a domain setting up arms no timer and writes nothing', async () => {
  let before = armed()
  let { g, time } = bound({ on: 'domains', rows: held({ domains: [pending] }) })
  equal([armed() - before, time.pending()], [0, 0])
  await time.advance(86_400_000)
  equal(acts(g), [])
})

test('a domain that starts serving while the page is open is drawn as live', () => {
  let { root, g } = bound({ on: 'domains', rows: held({ domains: [pending] }) })
  g.set(
    spaceDomains(SPACE),
    domainRows(SPACE, [{ ...pending, stage: 'active', records: undefined }]),
  )
  equal(root.querySelector('[data-domain-stage]'), null)
  equal(
    /\b0\b/.test(root.querySelector('[data-owned-domain]')!.textContent!),
    false,
  )
})

test('the registrar is asked for what was typed, once typing rests', async () => {
  let { root, g, time } = bound({ on: 'domains' })
  let field = root.querySelector<HTMLInputElement>('#domain-query')!
  let type = (value: string) => {
    field.value = value
    let { Event } = root.ownerDocument.defaultView!
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  let asked = () => g.open.filter((l) => [oa, oak].includes(l))
  let [oa, oak] = [domainOffers('oa'), domainOffers('oak')]
  type('oa')
  await time.advance(RESTS - 1)
  type('oak')
  equal(asked(), [])
  await time.advance(RESTS)
  equal(asked(), [oak])
})

test('a search watches the registrar’s offers for what was typed', () => {
  let { root, g, submit } = bound({ on: 'domains' })
  root.querySelector<HTMLInputElement>('#domain-query')!.value = 'oak '
  submit(root.querySelector('[data-domain-search]')!)
  equal(shown(root, '[data-search-status]'), ['Searching…'])
  g.set(
    domainOffers('oak'),
    offerRows('oak', [{ name: 'oak.test', first: '$10', renewal: '$12' }]),
  )
  equal(shown(root, '[data-search-status]'), ['1 domain available.'])
  equal(root.textContent!.includes('oak.test'), true)
})

let oak = {
  name: 'oak.test',
  first: '$10',
  renewal: '$12',
  cents: 1000,
  renews: 1200,
}
let slot = (root: HTMLElement) => root.querySelector('[data-domain-suggested]')!

test('the page opens with a place held for the domains suggested for the space, the last kept shown at once', () => {
  let drawn = (rows: ReturnType<typeof held>) =>
    slot(page(spaceView('domains'), rows))
  let none = drawn(held())
  equal(none.querySelector('[data-yak-loading]') != null, true)
  equal(none.querySelector('.Rows-held') != null, true)
  let kept = drawn({ ...held(), suggested: suggestionRows(SPACE, [oak]) })
  equal(kept.textContent!.includes('oak.test'), true)
  equal(kept.querySelector('[data-yak-loading]') != null, true)
})

test('the fresh suggestions replace the kept ones, each with Buy, and a search takes their place', () => {
  let { root, g, submit } = bound({ on: 'domains' })
  g.set(domainSuggestions(SPACE), suggestionRows(SPACE, [oak]))
  equal(
    slot(root).querySelector('[data-domain-buy] button')!.textContent,
    'Buy · $10',
  )
  equal(slot(root).querySelector('[data-yak-loading]'), null)
  root.querySelector<HTMLInputElement>('#domain-query')!.value = 'elm'
  submit(root.querySelector('[data-domain-search]')!)
  equal(root.querySelector('[data-domain-suggested]'), null)
})

test('suggestions that could not be read say so in their place', () => {
  let { root, g } = bound({ on: 'domains' })
  g.set(
    domainSuggestions(SPACE),
    suggestionRows(SPACE, [], 'Domain suggestions are unavailable right now.'),
  )
  equal(
    slot(root).textContent!.includes(
      'Domain suggestions are unavailable right now.',
    ),
    true,
  )
})

test('until each row is in, the page stays as the server drew it', () => {
  let root = page(spaceView('domains'))
  let before = root.innerHTML
  bindSpace(root, graph(ok))
  equal(root.innerHTML, before)
})
