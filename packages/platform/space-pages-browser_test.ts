import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { WriteRefused } from '@yaks/client'
import { FakeTime } from '@std/testing/time'
import { bindSpace, CHECKS } from './space-pages-browser.ts'
import { SAVE_THROUGH, type SavingForm } from './page-parts.ts'
import {
  binnedRows,
  domainOffers,
  domainRows,
  domainSuggestions,
  offerRows,
  settingsEid,
  settingsRow,
  spaceDomains,
  spaceSettings,
  spaceTrash,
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
import type { SpaceChoice } from './space-pick.ts'

// A space page bound to a page graph holding `rows`, each write answered by
// `answer`.
let bound = (
  {
    on = 'settings' as SpacePage,
    rows = held(),
    answer = ok,
    posted = (_: HTMLFormElement) => Promise.resolve(Response.json({})),
    spaces = [] as SpaceChoice[],
  } = {},
) => {
  let root = page(spaceView(on, { spaces }), rows)
  let g = graph(answer)
  for (let [line, kept] of lines(rows)) g.set(line, kept)
  let went: string[] = []
  bindSpace(root, g, (to) => went.push(to), posted)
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
  return { root, g, save, submit, went }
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
    byline: ['', 'on'],
    badge: [''],
  })
  equal(out, undefined)
  equal(acts(g), [[{
    eid: settingsEid(SPACE),
    spaceSettings: {
      space: SPACE,
      title: 'Family',
      slug: 'ada',
      home: '',
      byline: true,
      badge: false,
    },
  }]])
  let moving = bound({
    answer: (b) => {
      moving.g.set(spaceSettings(SPACE), [
        settingsRow(SPACE, settings({ slug: 'grove' })),
      ])
      return Promise.resolve(b)
    },
  })
  equal(await moving.save({ space: 'Grove' }), {
    to: '/manage/grove/settings',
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
    settingsRow(SPACE, settings({ title: 'Grove' })),
  ])
  equal(
    root.querySelector<HTMLInputElement>('[name=title]')?.value,
    'Grove',
  )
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

let trashed = held({ binned: [{ item: 'a1', kind: 'app', name: 'Notes' }] })

test('Restore takes the row off at once, and says where the app is back', async () => {
  let { root, g } = bound({
    on: 'trash',
    rows: trashed,
    answer: said('Restored at /notes/.'),
  })
  root.querySelector<HTMLElement>('[data-restore]')!.click()
  equal(root.querySelector('[data-restore]'), null)
  await tick()
  equal(acts(g), [[{ restoreBinned: { space: SPACE, item: 'a1' } }]])
  g.set(spaceTrash(SPACE), binnedRows(SPACE, []))
  equal(shown(root, '[data-said]'), ['Restored at /notes/.'])
})

test('a refused restore puts the row back and says why', async () => {
  let { root } = bound({
    on: 'trash',
    rows: trashed,
    answer: refused('The requested item is no longer in the trash.'),
  })
  root.querySelector<HTMLElement>('[data-restore]')!.click()
  await tick()
  equal(root.querySelectorAll('[data-restore]').length, 1)
  equal(shown(root, '[data-error-text]'), [
    'The requested item is no longer in the trash.',
  ])
})

test('a domain pointed or offered to a space picked is written as its act, and what it came to said beside it', async () => {
  let { root, g, submit } = bound({
    on: 'domains',
    rows: held({ domains: [domain()] }),
    answer: said('Offered to oak.'),
    spaces: [
      { eid: 'e-loved', slug: 'loved', title: 'Loved First', note: 'Yours' },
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
  name: 'oak.test',
  stage: 'pending',
  records: [
    {
      type: 'CNAME',
      name: 'oak.test',
      value: 'origin.saas.yaks.app',
      bare: true,
    },
    {
      type: 'TXT',
      name: '_cf.oak.test',
      value: 'token',
      arrived: true,
      purpose: 'Lets yaks.app confirm that you control oak.test.',
    },
    {
      type: 'MX',
      name: 'mail.oak.test',
      value: 'mx.test',
      priority: 10,
      mail: true,
      purpose: 'Carries mail to and from mail.oak.test through yaks.app.',
    },
  ],
})

test('a domain setting up by hand keeps every record under Set it up myself, each name and value copied', () => {
  let { root } = bound({ on: 'domains', rows: held({ domains: [pending] }) })
  let row = root.querySelector('[data-owned-domain]')!
  let fold = row.querySelector('details[data-domain-self]')!
  equal(fold.hasAttribute('open'), false)
  equal(fold.querySelector('summary')!.textContent, 'Set it up myself')
  // No record is anywhere but in the fold.
  equal(
    root.querySelectorAll('[data-domain-records]').length,
    fold.querySelectorAll('[data-domain-records]').length,
  )
  equal(
    [
      row.querySelector('[data-domain-standing]')!.textContent,
      row.querySelector('[data-domain-continue]')!.textContent,
      row.querySelector('[data-domain-continue]')!.getAttribute('href'),
    ],
    ['Not live yet.', 'Continue with the Operator', '/ada/operator'],
  )
  equal(/Ownership ·|DNS ·|Certificate ·/.test(row.textContent!), false)
  let records = root.querySelector('[data-domain-records]')!
  equal(
    [...records.querySelectorAll('.Copy_Text')].map((n) => n.textContent),
    ['_cf.oak.test', 'token'],
  )
  let mail = root.querySelectorAll('[data-domain-records]')[1]
  equal(
    [...mail.querySelectorAll('.Copy_Text')].map((n) => n.textContent),
    ['mail.oak.test', 'mx.test'],
  )
  equal(mail.textContent!.includes('MX · priority 10'), true)
  equal(
    mail.textContent!.includes(
      'ForCarries mail to and from mail.oak.test through yaks.app.',
    ),
    true,
  )
  equal(
    records.textContent!.includes(
      'ForLets yaks.app confirm that you control oak.test.',
    ),
    true,
  )
  equal(
    [...records.querySelectorAll<HTMLElement>('.Copy_Go')].every((b) =>
      !b.hidden
    ),
    true,
  )
  equal(records.textContent!.includes('Found'), true)
  equal(records.textContent!.includes('Not found yet'), false)
  // The bare name's own record is in the advanced view, and nowhere else.
  let advanced = fold.querySelector('[data-domain-advanced]')!
  equal(root.querySelectorAll('[data-domain-advanced]').length, 1)
  equal(
    [...advanced.querySelectorAll('.Copy_Text')].map((n) => n.textContent),
    ['oak.test', 'origin.saas.yaks.app'],
  )
  equal(advanced.textContent!.includes('Not found yet'), true)
})

test('a www name keeps its record in the default flow, with no advanced records', () => {
  let www = domain({
    name: 'www.oak.test',
    stage: 'pending',
    records: [{
      type: 'CNAME',
      name: 'www.oak.test',
      value: 'origin.saas.yaks.app',
    }],
  })
  let { root } = bound({ on: 'domains', rows: held({ domains: [www] }) })
  let row = root.querySelector('[data-owned-domain]')!
  equal(
    [...row.querySelector('[data-domain-records]')!.querySelectorAll(
      '.Copy_Text',
    )]
      .map((n) => n.textContent),
    ['www.oak.test', 'origin.saas.yaks.app'],
  )
  equal(root.querySelectorAll('[data-domain-advanced]').length, 0)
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
      waiting.querySelector('[data-domain-self]'),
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
      live.querySelector('[data-domain-self]'),
    ],
    ['Opens this space', null, null],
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
    'The hostname could not be served yet. Check that the records below match exactly.',
  )
})

test('while a domain sets up the page asks how far it has come, and stops once it serves', async () => {
  using time = new FakeTime()
  let { root, g } = bound({ on: 'domains', rows: held({ domains: [pending] }) })
  await time.tickAsync(CHECKS)
  equal(acts(g), [[{ checkDomain: { space: SPACE } }]])
  g.set(
    spaceDomains(SPACE),
    domainRows(SPACE, [{ ...pending, stage: 'active', records: undefined }]),
  )
  await time.tickAsync(CHECKS * 3)
  equal(acts(g).length, 1)
  equal(
    /\b0\b/.test(root.querySelector('[data-owned-domain]')!.textContent!),
    false,
  )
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
  let root = page(spaceView('trash'), trashed)
  let before = root.innerHTML
  bindSpace(root, graph(ok))
  equal(root.innerHTML, before)
})
